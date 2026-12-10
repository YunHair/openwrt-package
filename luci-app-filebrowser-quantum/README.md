# luci-app-filebrowser-quantum

一个用于 **OpenWrt 25.12**（及 24.10+）的 LuCI 插件，以**单二进制方式**运行 [FileBrowser Quantum](https://github.com/gtsteffaniak/filebrowser)，并通过 LuCI 界面完成安装、配置、启停与在线更新。

参考 `luci-app-gately-plus` 的成熟实现，具备：在线更新、自定义二进制路径、自定义配置目录、智能架构适配、procd 进程守护、自动更新（cron）与重置管理员密码等能力。

---

## 1. 功能特性

- **自定义二进制程序目录**：`binpath`（默认 `/usr/bin/filebrowser`），更新时把新二进制安装到此位置。
- **自定义配置目录**：`configdir`（默认 `/etc/filebrowser`），`config.yaml` 与 `filebrowser.sqlite` 均存放于此；更新只替换二进制，绝不改动该目录。
- **在线更新**：从官方 GitHub Releases 检测新版本，一键下载、校验、安装；支持 stable / beta 通道；未附带 checksums，改用 **ELF 魔数 + 文件大小 + 二进制自报版本** 三重校验。**「立即安装」点击即执行，不弹二次确认框**（风险提示常驻在按钮下方）。
- **智能架构适配**：自动识别 `amd64 / arm64 / armv7 / armv6 / riscv64`，下载对应官方资产 `linux-{arch}-filebrowser`。
- **进程守护**：基于 procd respawn，崩溃阈值 / 延迟 / 最大重试均可配置；异常退出自动拉起。
- **自动更新**：按「间隔天数 + 执行时刻」生成 cron，界面可「立即执行一次」；**该按钮同样点击即执行，不弹确认框**。
- **运行状态**：查看运行/版本/架构/进程/内存/运行时长，启停与重启服务，一键打开 Web 界面。
- **管理员密码**：全新安装后用户名 `admin`、初始密码固定为 `admin888`，首次登录无需先改密码；之后可在「基本设置」页重设（v2.0+ 走 `user set` CLI，≥8 位，会清除 2FA）。
- **不占内存**：下载包与解压临时文件放在独占临时目录，退出即清理；运行日志超过 512KB 自动截断保留尾部 256KB。
- **界面主题**：浅色 / 深色 / 跟随系统，可切换背景装饰。

> **架构限制**：官方上游仅提供 amd64 / arm64 / armv6 / armv7 / riscv64 的 Linux 二进制，**没有 mips / mips64 构建**。这些架构需自行把二进制放到 `binpath`，更新功能会提示「架构不支持」。

---

## 2. 依赖与兼容

- OpenWrt **25.12**（及 24.10+，使用 apk 或 opkg 均可）
- `luci-base`、`curl`、`ca-certificates`（HTTPS 下载需要 CA 证书）
- 本插件基于 **UCODE（非 Lua）** 开发，与 21.02 不兼容

---

## 3. 编译为 ipk / apk

### 方式一：放入 OpenWrt 源码树（推荐）

```bash
# 将整个目录拷入源码包目录
cp -a luci-app-filebrowser-quantum /path/to/openwrt/package/

cd /path/to/openwrt
./scripts/feeds update luci
./scripts/feeds install luci
make menuconfig   # Utilities 中选中 LUCI -> Applications -> luci-app-filebrowser-quantum
make package/luci-app-filebrowser-quantum/compile V=s
```

产物位于 `bin/packages/<arch>/luci/`（或 `packages_ci/`），主包与翻译包各一份：

```
luci-app-filebrowser-quantum_1.1.1-r1_all.ipk            # 主包（英文原文）
luci-app-filebrowser-quantum_1.1.1-r1_all.apk
luci-i18n-filebrowser-quantum-zh-cn_1.1.1-r1_all.ipk     # 简体中文翻译包
luci-i18n-filebrowser-quantum-zh-cn_1.1.1-r1_all.apk
```

### 方式二：在 OpenWrt SDK 中单独编译

将目录放入 SDK 的 `package/` 后执行：

```bash
make package/luci-app-filebrowser-quantum/compile V=s
```

### 方式三：不装 SDK 直接打包（本仓库脚本）

```bash
python3 tools/build_pkg.py          # 四个包全部产出到 dist/
```

apk 由 apk-tools 3.x 的 `mkpkg` 生成。若 `apk` 不在 PATH，用 `APK_TOOL=/path/to/apk` 指定；
找不到工具时只产 ipk（不会生成坏包）。

打包时会自动做一次 **lmo 反向查表校验**（`tools/verify_lmo.py`）：用 LuCI 前端
`cbi.js` 里 `sfh()` 的独立移植算出每条 msgid 的哈希，再到 lmo 索引里反查。
任何一条查不到就直接中断打包——避免出现「包能装、界面却全英文」的哑巴亏。

单独跑校验：

```bash
python3 tools/po2lmo.py   po/zh_Hans/filebrowserquantum.po /tmp/x.lmo
python3 tools/verify_lmo.py /tmp/x.lmo po/zh_Hans/filebrowserquantum.po
```

### 安装

**主包只有英文。** 需要中文界面时再装对应的翻译包，两者版本必须一致。

```bash
# opkg（传统固件）
opkg install luci-app-filebrowser-quantum_1.1.1-r1_all.ipk
opkg install luci-i18n-filebrowser-quantum-zh-cn_1.1.1-r1_all.ipk

# apk（OpenWrt 24.10+ / 25.12，未签名包需 --allow-untrusted）
apk add --allow-untrusted ./luci-app-filebrowser-quantum_1.1.1-r1_all.apk
apk add --allow-untrusted ./luci-i18n-filebrowser-quantum-zh-cn_1.1.1-r1_all.apk
```

翻译包依赖主包，单独安装会被包管理器拒绝。安装后在「系统 → 系统 → 语言和界面」选择
`简体中文`（或 `uci set luci.languages.zh_Hans=...`）即可生效。

翻译走 LuCI 标准机制：`.lmo` 装到 `/usr/lib/lua/luci/i18n/`，LuCI 服务端按
`*.zh-cn.lmo` 通配符整目录加载，前端 `cbi.js` 的 `_()` 再按 SFH 哈希查表。
因此**源码里不内置中文词表**，主包永远是纯英文。

若装完仍是英文，按顺序排查：

1. `opkg list-installed | grep filebrowser-quantum` 确认翻译包真的装上了；
2. `ls -l /usr/lib/lua/luci/i18n/ | grep filebrowserquantum` 确认 lmo 存在（约 13 KB）；
3. `uci get luci.main.lang` 是否为 `zh-cn`（不是 `auto` 时浏览器语言被忽略）；
4. 强制刷新浏览器（`Ctrl+F5`），LuCI 会缓存静态资源。

安装后在 LuCI 菜单 **服务 → FileBrowser Quantum** 中打开。

---

## 4. 快速上手

1. 进入 **服务 → FileBrowser Quantum → 下载更新**，点击 **检查更新**，在版本列表中点 **安装**。
2. 到 **基本设置** 页确认：
   - `二进制程序路径`：默认 `/usr/bin/filebrowser`
   - `配置目录`：默认 `/etc/filebrowser`
   - `共享根目录`：默认 `/mnt`（改为你要分享的实际目录，需程序可读）
   - `Web 端口`：默认 `8080`
   - 改完点页面右下角 **保存** 生效。
3. 回到 **运行状态**，勾选 **启用 FileBrowser**，确认状态为「运行中」，再点 **打开 Web 界面**。
4. 首次登录：用户名 `admin`，初始密码固定为 `admin888`，装好即可直接登录，不需要先设密码。首次建库完成后插件会自动把初始密码从 `config.yaml` 移除（否则上游每次启动都会把密码重置回默认值），之后在「基本设置 → 设置新密码」里改过的密码会一直生效。
   - 初始密码可用 `uci set filebrowser_quantum.filebrowser.default_password='你的密码'` 修改，仅对下一次全新安装（数据库不存在时）生效；
   - 忘记密码时，删除配置目录下的 `filebrowser.sqlite*` 后重启，会按初始密码重新建库（会丢失用户、分享等数据）。

---

## 5. 目录结构（对应固件路径）

```
luci-app-filebrowser-quantum/
├── Makefile
├── htdocs/luci-static/resources/
│   ├── filebrowserquantum/
│   │   ├── common.js                       公共模块（RPC 封装/主题/表单）
│   │   └── filebrowserquantum.css          样式
│   └── view/filebrowserquantum/
│       ├── status.js                       运行状态页
│       ├── config.js                       基本设置页
│       └── update.js                       下载更新页
├── po/zh_Hans/filebrowserquantum.po        中文翻译（英文 msgid → 中文 msgstr，299 条）
├── tools/                                  构建与校验脚本（不装进固件）
└── root/                                    → 固件根目录
    ├── etc/config/filebrowser_quantum      UCI 配置（conffiles，升级保留）
    ├── etc/init.d/filebrowser-quantum      procd 服务脚本
    ├── usr/lib/lua/luci/i18n/                  （空；lmo 由翻译包提供，不随主包）
    ├── usr/libexec/
    │   ├── filebrowser-quantum-update.sh     更新脚本
    │   ├── filebrowser-quantum-logtrim.sh    日志守卫
    │   ├── filebrowser-quantum-package.sh    卸载清理
    │   └── rpcd/luci.filebrowser-quantum     ubus API（ucode）
    └── usr/share/
        ├── luci/menu.d/luci-app-filebrowser-quantum.json
        └── rpcd/acl.d/luci-app-filebrowser-quantum.json
```

---

## 6. UCI 配置项

| 项 | 默认 | 说明 |
|---|---|---|
| `enabled` | 0 | 启用服务与开机自启 |
| `port` | 8080 | `config.yaml` 的 `http.port` |
| `binpath` | `/usr/bin/filebrowser` | 二进制路径 |
| `configdir` | `/etc/filebrowser` | 配置目录 |
| `source_path` | `/mnt` | `server.sources[0].path` |
| `arch` | auto | amd64/arm64/armv7/armv6/riscv64 |
| `release_type` | stable | stable / beta |
| `github_mirror` | 空 | 加速镜像前缀 |
| `respawn_threshold/timeout/retry` | 3600/30/5 | procd 守护参数 |
| `delay` | 60 | 开机延迟启动（秒） |
| `auto_update` | 0 | 启用自动更新 |
| `update_interval` / `update_time` | 7 / 03:00 | 更新计划（界面按这两项生成 cron） |

UCI 配置文件路径：`/etc/config/filebrowser_quantum`，section 名 `filebrowser`。

---

## 7. API 与脚本速查

**ubus 对象**：`luci.filebrowser-quantum`
`get_status` / `get_system_info` / `get_process_stats` / `get_settings` / `save_settings` / `toggle_service` / `set_admin_password` / `regenerate_config` / `get_upstream_version` / `do_update` / `get_update_status` / `run_auto_update` / `get_auto_run_status` / `get_auto_update_log` / `clean_update` / `get_arch` / `get_theme` / `set_theme` / `get_bg` / `set_bg`

**更新脚本**：`/usr/libexec/filebrowser-quantum-update.sh`
```bash
filebrowser-quantum-update.sh check [stable|beta] [arch]
filebrowser-quantum-update.sh download <tag> <filename> [binpath]
filebrowser-quantum-update.sh auto [cron|manual]
filebrowser-quantum-update.sh detect_arch
```

---

## 8. 卸载

```bash
apk del luci-app-filebrowser-quantum   # 或 opkg remove
```

卸载会停止服务、取消自启、移除自动更新 crontab；**保留**二进制、配置目录与 UCI 配置。如需彻底清理：

```bash
rm -f /usr/bin/filebrowser
rm -rf /etc/filebrowser /etc/config/filebrowser_quantum
```

---

## 9. 实现依据

- 参考项目：<https://github.com/YunHair/luci-app-gately-plus>
- FileBrowser Quantum 文档：<https://filebrowserquantum.com/en/docs/>
  - Linux 安装：<https://filebrowserquantum.com/en/docs/getting-started/linux/>
  - CLI 命令：<https://filebrowserquantum.com/en/docs/reference/cli/>
  - 环境变量：<https://filebrowserquantum.com/en/docs/reference/environment-variables/>
  - 配置文件：<https://filebrowserquantum.com/en/docs/getting-started/config/>
  - 版本通道：<https://filebrowserquantum.com/en/docs/getting-started/version/>
- 二进制发布：<https://github.com/gtsteffaniak/filebrowser/releases>

### 关键运行参数对照（v2.0.x stable）

| 用途 | 命令/参数 |
|---|---|
| 启动 | `filebrowser -c /etc/filebrowser/config.yaml` |
| 版本探测 | `filebrowser version`（输出含 `Version : v2.1.0-stable`） |
| 配置格式 | YAML，`http.port` / `server.sources[].path` / `server.database.path` / `auth.adminUsername` |
| 数据库 | 默认 `./filebrowser.sqlite`，此处显式设为 `configdir/filebrowser.sqlite` |
| 设置密码 | `filebrowser user set admin --password -c config.yaml`（密码走 stdin） |
| 环境密钥 | `FILEBROWSER_ADMIN_PASSWORD` / `FILEBROWSER_DATABASE_PATH` 等 |
