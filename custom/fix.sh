#!/usr/bin/env bash
# 修复从 kiddin9/op-packages 同步过来的 luci-app-unblockneteasemusic
#
# 1. LuCI ACL 放行运行日志路径：
#    OpenWrt 中 /var/run 是指向 /tmp/run 的软链接，rpcd 的 ACL 按真实路径校验；
#    上游 ACL 只放行了 /var/run/unblockneteasemusic/run.log，导致 LuCI 页面读取
#    运行日志时显示错误。这里同时放行 /var/run/... 与 /tmp/run/...。
#
# 2. NFTSet 2 小时超时导致解锁失效：
#    上游 nftables.ut 给 neteasemusic / neteasemusic6 设置了 timeout 2h，
#    且只在启动服务时用网易 HTTPDNS 拉取一次 IP；之后依赖 dnsmasq 的 nftset=
#    续期。但网易云 App 内置 HTTPDNS（music.httpdns.c.163.com）会绕过本地 DNS，
#    集合 2 小时后清空，解锁失效，必须重启插件恢复。
#    这里加入 keepalive.sh 并挂到每 30 分钟 cron：定期刷新 IP 集合（8h 超时）、
#    并在 nft 规则或 dnsmasq 配置丢失时自动重建，无需再手动重启插件。
#
# 特性：幂等，可重复执行；由 .github/workflows/autosync.yml 在同步后自动调用。

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PKG="$REPO_ROOT/luci-app-unblockneteasemusic"
ACL_FILE="$PKG/root/usr/share/rpcd/acl.d/luci-app-unblockneteasemusic.json"
INITD_FILE="$PKG/root/etc/init.d/unblockneteasemusic"
NFT_TPL="$PKG/root/usr/share/unblockneteasemusic/nftables.ut"
MAKEFILE="$PKG/Makefile"
SHARE_DIR="$PKG/root/usr/share/unblockneteasemusic"

for f in "$ACL_FILE" "$INITD_FILE" "$NFT_TPL" "$MAKEFILE"; do
    [ -f "$f" ] || { echo "[fix.sh] 未找到文件: $f" >&2; exit 1; }
done

# ---------------------------------------------------------------------------
# 1. LuCI ACL：放行 /var/run 与 /tmp/run 两个日志路径
# ---------------------------------------------------------------------------
python3 - "$ACL_FILE" <<'PY'
import json
import re
import sys
from collections import OrderedDict

acl_path = sys.argv[1]

with open(acl_path, "r", encoding="utf-8") as f:
    data = json.load(f, object_pairs_hook=OrderedDict)

read_files = (
    data.setdefault("luci-app-unblockneteasemusic", OrderedDict())
        .setdefault("read", OrderedDict())
        .setdefault("file", OrderedDict())
)

for log_path in (
    "/var/run/unblockneteasemusic/run.log",
    "/tmp/run/unblockneteasemusic/run.log",
):
    read_files[log_path] = ["read"]

text = json.dumps(data, ensure_ascii=False, indent="\t")
# 保持与上游一致的单行数组风格：[ "read" ]
text = re.sub(r'(:\s*)\[\s*("[^"]+"(?:\s*,\s*"[^"]+")*)\s*\]', r"\1[ \2 ]", text)

# 写回前校验 JSON 合法性
json.loads(text)

with open(acl_path, "w", encoding="utf-8") as f:
    f.write(text + "\n")
PY

echo '[fix.sh] LuCI ACL 已放行 /var/run 与 /tmp/run 运行日志路径'

# ---------------------------------------------------------------------------
# 2. NFTSet 保活脚本：随插件打包到 /usr/share/unblockneteasemusic/keepalive.sh
# ---------------------------------------------------------------------------
cat > "$SHARE_DIR/keepalive.sh" <<'KEEPALIVE_EOF'
#!/bin/sh
# UnblockNeteaseMusic NFTSet 保活脚本（OpenWrt / ImmortalWrt, fw4）
#
# 解决 neteasemusic / neteasemusic6 集合 2 小时超时清空后解锁失效的问题，
# 同时可自愈 fw4.nft 或 dnsmasq 配置丢失导致的规则缺失。
# 由 /etc/init.d/unblockneteasemusic 在启用 NFTSet 劫持时写入 crontab，每 30 分钟执行。

NAME="unblockneteasemusic"
RUN_DIR="/var/run/$NAME"
LOG="$RUN_DIR/keepalive.log"
DNSMASQ_DIR="$(uci -q get dhcp.@dnsmasq[0].confdir 2>/dev/null)"
[ -n "$DNSMASQ_DIR" ] || DNSMASQ_DIR="/tmp/dnsmasq.d"
HTTPDNS="http://httpdns.n.netease.com/httpdns/v2/d?domain=music.163.com,interface.music.163.com,interface3.music.163.com,apm.music.163.com,apm3.music.163.com,clientlog.music.163.com,clientlog3.music.163.com"

mkdir -p "$RUN_DIR"
log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$LOG"; }
if [ -f "$LOG" ] && [ "$(wc -l < "$LOG")" -ge 200 ]; then
	tail -n 50 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi

# 只在插件启用且使用 NFTSet 劫持时工作
[ "$(uci -q get "$NAME.config.enable")" = "1" ] || exit 0
[ "$(uci -q get "$NAME.config.hijack_ways")" = "use_ipset" ] || exit 0

# 1) 自愈：检查 nft 链与集合，以及 dnsmasq 的 nftset 配置
need_rebuild=0
nft list chain inet fw4 netease_cloud_music >/dev/null 2>&1 || need_rebuild=1
nft list chain inet fw4 netease_cloud_music_redir >/dev/null 2>&1 || need_rebuild=1
nft list set inet fw4 neteasemusic >/dev/null 2>&1 || need_rebuild=1
nft list set inet fw4 neteasemusic6 >/dev/null 2>&1 || need_rebuild=1
[ -s "$DNSMASQ_DIR/dnsmasq-$NAME.conf" ] || need_rebuild=1

if [ "$need_rebuild" -eq 1 ]; then
	log "nft/dnsmasq rules missing, rebuilding"
	for chain in netease_cloud_music_redir netease_cloud_music; do
		nft flush chain inet fw4 "$chain" 2>/dev/null
		nft delete chain inet fw4 "$chain" 2>/dev/null
	done
	for settable in neteasemusic neteasemusic6 acl_neteasemusic_http acl_neteasemusic_https; do
		nft flush set inet fw4 "$settable" 2>/dev/null
		nft delete set inet fw4 "$settable" 2>/dev/null
	done
	if [ -s "$RUN_DIR/fw4.nft" ]; then
		nft -f "$RUN_DIR/fw4.nft" 2>>"$LOG" && [ -s "$DNSMASQ_DIR/dnsmasq-$NAME.conf" ] || {
			log "rebuild failed, restarting service"
			/etc/init.d/"$NAME" restart
		}
	else
		log "fw4.nft missing, restarting service"
		/etc/init.d/"$NAME" restart
	fi
	exit 0
fi

# 2) 刷新 IP 集合：不重启服务、不打断现有连接
RAW="$(wget -T10 -qO- "$HTTPDNS" 2>/dev/null)"
if [ -z "$RAW" ]; then
	log "HTTPDNS returned empty, keep current set"
	exit 1
fi

V4="$(printf '%s\n' "$RAW" | jsonfilter -e '@.data.*.ip.*' 2>/dev/null | sort -u | tr '\n' ',' | sed 's/,$//')"
V6="$(printf '%s\n' "$RAW" | jsonfilter -e '@.data.*.ipv6.*' 2>/dev/null | sort -u | tr '\n' ',' | sed 's/,$//')"

if [ -n "$V4" ]; then
	nft flush set inet fw4 neteasemusic 2>/dev/null
	if ! nft add element inet fw4 neteasemusic "{ $V4 }" timeout 8h 2>>"$LOG"; then
		log "add ipv4 with timeout failed, retry without timeout"
		nft add element inet fw4 neteasemusic "{ $V4 }" 2>>"$LOG"
	fi
else
	log "no IPv4 from HTTPDNS"
fi

if [ -n "$V6" ]; then
	nft flush set inet fw4 neteasemusic6 2>/dev/null
	if ! nft add element inet fw4 neteasemusic6 "{ $V6 }" timeout 8h 2>>"$LOG"; then
		log "add ipv6 with timeout failed, retry without timeout"
		nft add element inet fw4 neteasemusic6 "{ $V6 }" 2>>"$LOG"
	fi
fi

log "refreshed ipv4=$(printf '%s' "$V4" | tr ',' ' ' | wc -w) ipv6=$(printf '%s' "$V6" | tr ',' ' ' | wc -w)"
KEEPALIVE_EOF
chmod 755 "$SHARE_DIR/keepalive.sh"

# ---------------------------------------------------------------------------
# 3. 修改 init.d：启用 NFTSet 劫持时写入保活 cron；stop 时原有 sed 会自动清理
# ---------------------------------------------------------------------------
# 4. 延长 nftables.ut 集合超时：统一改为 8h，给刷新失败留缓冲
# ---------------------------------------------------------------------------
# 5. 抬升 PKG_RELEASE 到至少 5，使补丁包能覆盖已安装的旧版；跟随上游版本增长
# ---------------------------------------------------------------------------
python3 - "$INITD_FILE" "$NFT_TPL" "$MAKEFILE" "$SHARE_DIR" "$ACL_FILE" <<'PY'
import os
import re
import sys

initd_path, nft_path, makefile_path, share_dir, acl_path = sys.argv[1:6]

def fail(msg):
    raise SystemExit(f"[fix.sh] {msg}")

# 3) 在 start_service 的 /etc/init.d/cron restart 之前插入保活 cron
with open(initd_path, "r", encoding="utf-8") as f:
    initd = f.read()
if "keepalive.sh" not in initd:
    marker = "\t/etc/init.d/cron restart"
    pos = initd.find("update.sh update_core")
    idx = initd.find(marker, pos) if pos != -1 else -1
    if idx == -1:
        idx = initd.rfind(marker)
    if idx == -1:
        fail("init.d 中未找到 /etc/init.d/cron restart 锚点，请检查上游脚本")
    insert = (
        '\tlocal keepalive_ways\n'
        '\tconfig_get keepalive_ways "config" "hijack_ways" "use_ipset"\n'
        '\tif [ "$keepalive_ways" = "use_ipset" ]; then\n'
        '\t\techo -e "*/30 * * * * $UNM_DIR/keepalive.sh" >> "/etc/crontabs/root"\n'
        '\tfi\n'
    )
    with open(initd_path, "w", encoding="utf-8") as f:
        f.write(initd[:idx] + insert + initd[idx:])

# 4) 集合默认超时统一改为 8h（不写死 2h，兼容上游调整超时值）
with open(nft_path, "r", encoding="utf-8") as f:
    nft = f.read()
nft_new, n = re.subn(r"timeout\s+\d+[smhd];", "timeout 8h;", nft)
if n != 2:
    fail(f"nftables.ut 中 timeout 声明出现 {n} 次（应为 2 次），请检查上游模板")
if nft_new != nft:
    with open(nft_path, "w", encoding="utf-8") as f:
        f.write(nft_new)

# 5) 修订号不低于 5，且跟随上游增长（幂等，重复执行不会继续 +1）
with open(makefile_path, "r", encoding="utf-8") as f:
    mk = f.read()
m = re.search(r"^(PKG_RELEASE:=)(\d+)\s*$", mk, re.M)
if not m:
    fail("Makefile 中未找到 PKG_RELEASE")
release = int(m.group(2))
target = max(release, 5)
if target != release:
    with open(makefile_path, "w", encoding="utf-8") as f:
        f.write(mk[:m.start(2)] + str(target) + mk[m.end(2):])

# 自检：任何一项不满足就让步骤失败，避免把未打补丁的版本静默推入仓库
keepalive = os.path.join(share_dir, "keepalive.sh")
if not (os.path.isfile(keepalive) and os.access(keepalive, os.X_OK)):
    fail("keepalive.sh 缺失或不可执行")
with open(initd_path, "r", encoding="utf-8") as f:
    if "keepalive.sh" not in f.read():
        fail("init.d 未写入 keepalive cron")
with open(nft_path, "r", encoding="utf-8") as f:
    tpl = f.read()
for name in ("set neteasemusic {", "set neteasemusic6 {", "chain netease_cloud_music"):
    if name not in tpl:
        fail(f"nftables.ut 缺少 {name}，keepalive.sh 的硬编码集合/链名可能已失效")
if tpl.count("timeout 8h;") != 2:
    fail("nftables.ut 集合超时未全部设为 8h")
with open(acl_path, "r", encoding="utf-8") as f:
    acl = f.read()
for p in ("/var/run/unblockneteasemusic/run.log", "/tmp/run/unblockneteasemusic/run.log"):
    if p not in acl:
        fail(f"ACL 缺少日志路径 {p}")
PY

echo "[fix.sh] 已加入 keepalive.sh、定时刷新、8h 集合超时并抬升修订号（自检通过）"
