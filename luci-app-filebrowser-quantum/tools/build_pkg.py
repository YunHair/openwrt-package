#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把本插件打成 OpenWrt 标准双包（英文主包 + 简体中文翻译包），同时产出 ipk 与 apk。

产物（dist/）：
    luci-app-filebrowser-quantum_<ver>-r<rel>_all.ipk        主包（仅英文原文）
    luci-i18n-filebrowser-quantum-zh-cn_<ver>-r<rel>_all.ipk 翻译包（仅 lmo）
    luci-app-filebrowser-quantum_<ver>-r<rel>_all.apk         主包（apk-tools 3.x / ADB v3）
    luci-i18n-filebrowser-quantum-zh-cn_<ver>-r<rel>_all.apk  翻译包（apk-tools 3.x / ADB v3）

安装路径（对齐 feeds/luci/luci.mk）：
    root/*                              -> /
    htdocs/luci-static/resources/*      -> /www/luci-static/resources/
    po/zh_Hans/*.po                     -> 独立翻译包内 /usr/lib/lua/luci/i18n/*.lmo

ipk 结构（2026 实测）：OpenWrt 的 .ipk 是 gzip 压缩的 tar，外层依次放
    ./debian-binary（"2.0\\n"）、./data.tar.gz、./control.tar.gz
按 Debian 的 ar 容器打，opkg 会报 Malformed package file。

apk 结构（apk-tools 3.x，OpenWrt 24.10+）：ADB v3 容器，由官方 `apk mkpkg` 生成
    不支持安装脚本（apk 无 postinst 能力），故 apk 包不含 postinst/prerm/postrm
未签名包安装需 `apk add --allow-untrusted`。

用法：
    python3 tools/build_pkg.py                 # 四个包全部产出到 dist/
    python3 tools/build_pkg.py --out /tmp/out
"""
import argparse
import gzip
import hashlib
import io
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
PKG_DIR = os.path.dirname(HERE)
sys.path.insert(0, HERE)

from po2lmo import parse_po, build as build_lmo  # noqa: E402
from verify_lmo import verify as verify_lmo_independent  # noqa: E402

PKG_NAME = "luci-app-filebrowser-quantum"
APP_NAME = "filebrowserquantum"                    # 前端资源目录 / lmo 文件名
I18N_NAME = "luci-i18n-filebrowser-quantum-zh-cn"
PO_FILE = os.path.join(PKG_DIR, "po", "zh_Hans", "filebrowserquantum.po")

PKG_DEPS = ["luci-base", "curl", "ca-certificates", "ucode", "ucode-mod-fs"]
CONFFILES = ["/etc/config/filebrowser_quantum"]
DEBIAN_CONTENT = b"2.0\n"
HOMEPAGE = "https://github.com/Yunhair/luci-app-filebrowser-quantum"

EXEC_PATTERNS = [
    r"^etc/init\.d/",
    r"^etc/uci-defaults/",
    r"^usr/libexec/",
    r"^usr/sbin/",
    r"^usr/bin/",
]


# --------------------------------------------------------------------------- #
# 基础工具
# --------------------------------------------------------------------------- #
def read_makefile_var(text, name, default=""):
    m = re.search(r"^%s\s*:?=\s*(.+)$" % re.escape(name), text, re.M)
    return m.group(1).strip() if m else default


def norm_exec(relpath):
    return 0o755 if any(re.search(p, relpath) for p in EXEC_PATTERNS) else 0o644


def build_epoch():
    v = os.environ.get("SOURCE_DATE_EPOCH", "")
    try:
        return int(v) if v else int(time.time())
    except ValueError:
        return int(time.time())


def tar_gz_bytes(items, epoch, dot_prefix):
    """items: [(相对路径, bytes|None, mode)]；None 表示目录。

    dot_prefix=True 时成员名为 ./xxx（ipk 的 data.tar.gz 惯例）；
    False 时无前缀（apk 数据段惯例）。
    """
    buf = io.BytesIO()
    gz = gzip.GzipFile(fileobj=buf, mode="wb", mtime=0, compresslevel=9)
    tf = tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT)

    def name_of(rel):
        return ("./" + rel) if dot_prefix else rel

    dirs = set()
    for rel, data, _ in items:
        parts = rel.split("/")[:-1]
        for i in range(1, len(parts) + 1):
            dirs.add("/".join(parts[:i]))

    if dot_prefix:
        dirs.add("")
    for d in sorted(dirs):
        ti = tarfile.TarInfo(name_of(d) if d else "./")
        ti.type = tarfile.DIRTYPE
        ti.mode = 0o755
        ti.uid = ti.gid = 0
        ti.uname = ti.gname = "root"
        ti.mtime = epoch
        tf.addfile(ti)

    for rel, data, mode in sorted(items, key=lambda x: x[0]):
        ti = tarfile.TarInfo(name_of(rel))
        ti.size = len(data)
        ti.mode = mode
        ti.uid = ti.gid = 0
        ti.uname = ti.gname = "root"
        ti.mtime = epoch
        tf.addfile(ti, io.BytesIO(data))

    tf.close()
    gz.close()
    return buf.getvalue()


def split_gz_streams(data):
    """按 gzip 流切分（apk 是多流拼接）。"""
    out, rest = [], data
    while rest:
        d = zlib.decompressobj(16 + zlib.MAX_WBITS)
        chunk = d.decompress(rest) + d.flush()
        out.append(chunk)
        rest = d.unused_data
    return out


# --------------------------------------------------------------------------- #
# 文件收集
# --------------------------------------------------------------------------- #
def collect_main_files():
    """收集主包文件：root/ 去掉 i18n 目录 + htdocs 映射到 /www。

    返回 [(安装内路径, bytes, mode)]。翻译由独立包提供，主包绝不含 lmo。
    """
    items = []

    def walk(src_root, prefix):
        for root, dirs, files in os.walk(src_root):
            dirs.sort()
            for f in sorted(files):
                if f == ".DS_Store" or f.endswith(".pyc"):
                    continue
                sp = os.path.join(root, f)
                rel = os.path.relpath(sp, src_root).replace(os.sep, "/")
                full = prefix + rel
                # 主包不带任何 lmo，避免与 luci-i18n-* 包文件冲突
                if full.startswith("usr/lib/lua/luci/i18n/"):
                    continue
                with open(sp, "rb") as fh:
                    items.append((full, fh.read(), norm_exec(full)))

    walk(os.path.join(PKG_DIR, "root"), "")
    res = os.path.join(PKG_DIR, "htdocs", "luci-static", "resources")
    if os.path.isdir(res):
        walk(res, "www/luci-static/resources/")
    return items


def make_lmo():
    """生成 lmo，并用**独立实现**的 SFH 反向查表校验。

    注意：绝不能只做「同实现自洽校验」——曾经因为 po2lmo.py 的哈希把 += 写成 ^=，
    lmo 结构完全合法、自洽校验通过，但真实 LuCI 前端一条都查不到（界面全英文）。
    verify_lmo.py 里是 cbi.js sfh() 的独立移植，两者互为参照。
    """
    text = open(PO_FILE, encoding="utf-8").read()
    pairs = [(m, t) for m, t in parse_po(text) if m and t and m != t]
    pairs.sort()
    lmo, n = build_lmo(pairs)
    ok, problems = verify_lmo_independent(lmo, text)
    if not ok:
        raise SystemExit(
            "[i18n] lmo 校验失败，前端将无法显示中文（共 %d 项）：\n  %s"
            % (len(problems), "\n  ".join(problems[:10]))
        )
    return lmo, n


# --------------------------------------------------------------------------- #
# ipk
# --------------------------------------------------------------------------- #
def ipk_write(out, members, epoch):
    buf = io.BytesIO()
    gz = gzip.GzipFile(fileobj=buf, mode="wb", mtime=epoch)
    tf = tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT)
    for name, data in members:
        ti = tarfile.TarInfo("./" + name)
        ti.size = len(data)
        ti.mode = 0o644
        ti.uid = ti.gid = 0
        ti.uname = ti.gname = "root"
        ti.mtime = epoch
        tf.addfile(ti, io.BytesIO(data))
    tf.close()
    gz.close()
    with open(out, "wb") as fh:
        fh.write(buf.getvalue())


def ipk_verify(path):
    if open(path, "rb").read(2) != b"\x1f\x8b":
        raise SystemExit("[verify] ipk 不是 gzip 开头: " + path)
    with tarfile.open(path, "r:gz") as tf:
        names = [ti.name for ti in tf.getmembers()]
        sizes = {ti.name: ti.size for ti in tf.getmembers()}
        if names != ["./debian-binary", "./data.tar.gz", "./control.tar.gz"]:
            raise SystemExit("[verify] ipk 成员顺序错误: %s" % names)
        if tf.extractfile("./debian-binary").read() != DEBIAN_CONTENT:
            raise SystemExit("[verify] debian-binary 内容错误")
        data = tf.extractfile("./data.tar.gz").read()
        ctrl = tf.extractfile("./control.tar.gz").read()
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tf:
        files = [ti.name for ti in tf.getmembers() if ti.isfile()]
    with tarfile.open(fileobj=io.BytesIO(ctrl), mode="r:gz") as tf:
        cfiles = [ti.name for ti in tf.getmembers() if ti.isfile()]
    if "./control" not in cfiles:
        raise SystemExit("[verify] control.tar.gz 缺 control")
    return files, cfiles, sizes


def build_ipk(out, pkg, ver, rel, epoch, items, control, extra_ctrl, data_prefix_dot=True):
    data_tgz = tar_gz_bytes(items, epoch, dot_prefix=True)
    ctrl_items = [("control", control.encode("utf-8"), 0o644)]
    for n, body, mode in extra_ctrl:
        ctrl_items.append((n, body.encode("utf-8"), mode))
    ctrl_tgz = tar_gz_bytes(ctrl_items, epoch, dot_prefix=True)
    path = os.path.join(out, "%s_%s-r%s_all.ipk" % (pkg, ver, rel))
    ipk_write(path, [("debian-binary", DEBIAN_CONTENT),
                     ("data.tar.gz", data_tgz),
                     ("control.tar.gz", ctrl_tgz)], epoch)
    files, cfiles, sizes = ipk_verify(path)
    print("[ipk] %-58s %6d B  %2d files  ctrl=%d"
          % (os.path.basename(path), os.path.getsize(path), len(files), len(cfiles)))
    return path


# --------------------------------------------------------------------------- #
# apk（apk-tools 3.x 官方 mkpkg；OpenWrt 24.10+ / 25.12 的 apk 3 使用 v3 包格式）
# --------------------------------------------------------------------------- #
def find_apk_tool():
    env = os.environ.get("APK_TOOL", "").strip()
    if env and os.path.isfile(env) and os.access(env, os.X_OK):
        return env
    return shutil.which("apk")


def build_apk(out, pkg, ver, rel, epoch, items, desc, deps):
    """调用 apk mkpkg 生成 v3 包；工具缺失时跳过并返回 None。"""
    tool = find_apk_tool()
    if not tool:
        print("[apk] 跳过：未找到 apk 工具（可设置 APK_TOOL=/path/to/apk）")
        return None

    tmp = os.path.join(out, ".apk-stage")
    shutil.rmtree(tmp, ignore_errors=True)
    root = os.path.join(tmp, "root")
    for relp, data, mode in items:
        dst = os.path.join(root, relp)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(dst, "wb") as fh:
            fh.write(data)
        os.chmod(dst, mode)

    path = os.path.join(out, "%s_%s-r%s_all.apk" % (pkg, ver, rel))
    cmd = [tool, "mkpkg", "--output", path,
           "--info", "name:%s" % pkg,
           "--info", "version:%s-r%s" % (ver, rel),
           "--info", "arch:all",
           "--info", "description:%s" % desc,
           "--info", "license:Apache-2.0",
           "--info", "url:%s" % HOMEPAGE,
           "--info", "origin:%s" % pkg,
           "--info", "maintainer:WorkBuddy"]
    if deps:
        cmd += ["--info", "depends:%s" % " ".join(deps)]
    cmd += ["--files", root]

    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0 or not os.path.isfile(path):
        raise SystemExit("[apk] mkpkg 失败: " + (r.stderr or r.stdout).strip())

    verify_apk(tool, path, pkg, ver, rel)
    shutil.rmtree(tmp, ignore_errors=True)
    print("[apk] %-58s %6d B  %2d files"
          % (os.path.basename(path), os.path.getsize(path), len(items)))
    return path


def verify_apk(tool, path, pkg, ver, rel):
    r = subprocess.run([tool, "adbdump", path], capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit("[verify] adbdump 失败: " + (r.stderr or "").strip())
    out = r.stdout
    for needle, label in (("name: %s" % pkg, "name"),
                          ("version: %s-r%s" % (ver, rel), "version"),
                          ("arch: all", "arch")):
        if needle not in out:
            raise SystemExit("[verify] apk %s 不符: %s" % (label, needle))


# --------------------------------------------------------------------------- #
# 主流程
# --------------------------------------------------------------------------- #
def extract_mk_script(mk, name):
    m = re.search(r"define Package/\$\(PKG_NAME\)/" + name + r"\n(.*?)\nendef", mk, re.S)
    body = (m.group(1) if m else "").replace("$$", "$") + "\n"
    return body


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(PKG_DIR, "dist"))
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    mk = open(os.path.join(PKG_DIR, "Makefile"), encoding="utf-8").read()
    ver = read_makefile_var(mk, "PKG_VERSION", "1.1")
    rel = read_makefile_var(mk, "PKG_RELEASE", "1")
    epoch = build_epoch()

    # ---- 主包 -------------------------------------------------------------
    items = collect_main_files()
    lmo, msg_n = make_lmo()

    # uci-defaults：首次启动时确保开机自启链接存在。
    # 这是 apk 路径的关键——apk 包不带 maintainer script，若无此脚本则
    # 安装后永远不会 /etc/init.d/... enable，重启后服务不启动。
    # 对 ipk 是幂等兜底（postinst 已 enable），并能修复历史遗留的链接缺失。
    autostart_rel = "etc/uci-defaults/luci-filebrowser-quantum-autostart"
    autostart_body = (
        '#!/bin/sh\n'
        '# 首次启动确保开机自启，之后 OpenWrt 会自动删除本脚本。\n'
        '/etc/init.d/filebrowser-quantum enable >/dev/null 2>&1 || true\n'
        'exit 0\n'
    ).encode("utf-8")
    items.append((autostart_rel, autostart_body, 0o755))

    # Build/Prepare 等价：把版本写进前端常量（只改产物，不动源码）
    for i, (relp, data, mode) in enumerate(items):
        if relp.endswith("filebrowserquantum/common.js"):
            txt = data.decode("utf-8")
            txt = re.sub(r"var FBQ_ASSET_VERSION = '[^']*';",
                         "var FBQ_ASSET_VERSION = '%s-r%s';" % (ver, rel), txt)
            items[i] = (relp, txt.encode("utf-8"), mode)

    total = sum(len(d) for _, d, _ in items)
    main_ctrl = (
        "Package: %s\n"
        "Version: %s-r%s\n"
        "Depends: %s\n"
        "Architecture: all\n"
        "Maintainer: WorkBuddy\n"
        "Installed-Size: %d\n"
        "Description: LuCI app for FileBrowser Quantum\n"
        " Manage FileBrowser Quantum as a single binary with custom binary path,\n"
        " custom config directory, procd supervision and online updates.\n"
        " Install %s for Simplified Chinese.\n"
        % (PKG_NAME, ver, rel, ", ".join(PKG_DEPS), (total + 1023) // 1024, I18N_NAME)
    )
    extra = [
        ("conffiles", "\n".join(CONFFILES) + "\n", 0o644),
        ("postinst", extract_mk_script(mk, "postinst"), 0o755),
        ("prerm", extract_mk_script(mk, "prerm"), 0o755),
        ("postrm", extract_mk_script(mk, "postrm"), 0o755),
    ]
    build_ipk(args.out, PKG_NAME, ver, rel, epoch, items, main_ctrl, extra)

    build_apk(args.out, PKG_NAME, ver, rel, epoch, items,
              "LuCI app for FileBrowser Quantum", PKG_DEPS)

    # ---- 翻译包 -----------------------------------------------------------
    i18n_rel = "usr/lib/lua/luci/i18n/%s.zh-cn.lmo" % APP_NAME
    # 与 feeds/luci/luci.mk 的 LuciTranslation 保持一致：翻译包额外注册语言显示名，
    # 否则「系统 → 语言和界面」里可能看不到「简体中文」这一项。
    uci_rel = "etc/uci-defaults/luci-i18n-filebrowser-quantum-zh-cn"
    uci_body = (
        "uci set luci.languages.zh_cn='\u7b80\u4f53\u4e2d\u6587'\n"
        "uci commit luci\n"
    ).encode("utf-8")
    i18n_items = [(i18n_rel, lmo, 0o644), (uci_rel, uci_body, 0o644)]
    i18n_ctrl = (
        "Package: %s\n"
        "Version: %s-r%s\n"
        "Depends: %s\n"
        "Architecture: all\n"
        "Maintainer: WorkBuddy\n"
        "Installed-Size: %d\n"
        "Description: Simplified Chinese translation for %s\n"
        " %d translated messages, installed as %s.\n"
        % (I18N_NAME, ver, rel, PKG_NAME, (len(lmo) + 1023) // 1024, PKG_NAME,
           msg_n, i18n_rel)
    )
    build_ipk(args.out, I18N_NAME, ver, rel, epoch, i18n_items, i18n_ctrl, [])

    build_apk(args.out, I18N_NAME, ver, rel, epoch, i18n_items,
              "Simplified Chinese translation for %s" % PKG_NAME, [PKG_NAME])

    print("[i18n] %d 条译文 -> %s" % (msg_n, i18n_rel))


if __name__ == "__main__":
    main()
