# luci-app-trackferry

TrackFerry 的 LuCI 管理界面（二进制模式）：在 OpenWrt / ImmortalWrt 上用 LuCI 管理官方 [madrays/trackferry](https://github.com/madrays/trackferry) 的 Linux 二进制，不依赖 Docker。

> **自用声明**
> 本项目是个人自用的小插件，按自己的设备和用法编写，只在 **ImmortalWrt 25.12**（aarch64，官方默认 busybox）上实测通过。
> 其他 OpenWrt / ImmortalWrt 版本、架构或第三方主题都没有完整测试过，请按需参考，使用风险自负。

## 功能

LuCI 菜单「服务 → TrackFerry」下有四个页面：

- **Status 状态** — 运行状态、PID / 运行时长、监听端口、崩溃保护状态，启动 / 停止 / 重启
- **Settings 设置** — 数据、缓存、配置目录，监听端口，媒体目录，运行身份 PUID / PGID（默认 `10001:10001`），崩溃保护参数，防火墙放行
- **Download & Update 下载与更新** — 自动识别架构（amd64 / arm64 / armv7），从 GitHub Releases 下载官方二进制，支持断点续传、GitHub 加速地址、定时检查更新
- **Logs 日志** — 按来源分别加载（运行日志 / 服务事件 / 界面操作 / 更新与下载），支持来源、级别、关键字筛选

其他说明：

- 官方二进制以 root 启动后会自行降权到 `10001:10001`，插件负责准备 `conf/data/cache` 的属主与权限（统一 `10001:10001` / `0755`），并补齐路径上级目录缺少的搜索位（`x`）
- 只依赖 OpenWrt 默认 busybox 命令（不依赖 `stat` 等可选 applet）
- 可作为 OpenWrt 源码包编译（使用 `menu.d` JSON 菜单，不依赖 `luci-lua-runtime`）

## 安装

**方式一：直接用 IPK**（当前版本 1.5.4，见 [Releases](https://github.com/YunHair/luci-app-trackferry/releases)）

```sh
opkg install /tmp/luci-app-trackferry_1.5.4_all.ipk
opkg install /tmp/luci-i18n-trackferry-zh-cn_1.5.4_all.ipk   # 简体中文，可选
```

**方式二：从源码编译**

把本仓库放到 OpenWrt / ImmortalWrt 的 `package/`（或 feeds）下，然后：

```sh
make menuconfig   # LuCI → Applications → luci-app-trackferry
make package/luci-app-trackferry/compile V=s
```

## 首次使用

1. 安装后重新登录 LuCI，进入「服务 → TrackFerry」
2. 到「Download & Update」下载官方二进制（默认保存到 `/usr/bin/trackferry-bin`）
3. 到「Settings」确认数据目录、缓存目录、监听端口，保存并应用
4. 回到「Status」启动服务，必要时到「Logs」查看运行日志

**注意**：数据、缓存、配置目录请放在 ext4（或其他支持 `chown` / `chmod` 的 Linux 分区）。vfat / exfat 挂载（部分 SD 卡默认挂载方式）不支持属主权限，官方二进制降权后可能无法写入。

## 配置

UCI 配置文件：`/etc/config/trackferry`

| 节 | 主要选项 |
| --- | --- |
| `main` | `enabled`、`binary_path`、`puid` / `pgid`、`data_dir` / `cache_dir` / `config_dir`、`listen` / `tv_listen`、`cast`、`music_dir`、`mv_dir`、`ffmpeg`、`holiday_url` 等 |
| `guard` | `auto_restart`、`crash_threshold`、`crash_window`、`restart_delay`、`max_retries` |
| `update` | `arch`（auto / amd64 / arm64 / armv7）、`gh_proxy`、`auto_update`、`check_days`、`check_time` |
| `firewall` | `auto_open`、`src_zone` |

一般在前端设置页修改即可，无需手改文件。

## 目录结构

```
root/usr/bin/trackferry-ctl       控制与状态（JSON）、配置生成、权限对齐、日志读取
root/usr/bin/trackferry-daemon    守护进程：启动二进制、崩溃保护、console.log 轮转
root/usr/bin/trackferry-download  下载与更新官方二进制
root/etc/init.d/trackferry        procd 服务脚本
htdocs/.../view/trackferry/       四个 LuCI JS 页面
root/usr/share/luci/menu.d/       菜单注册
root/usr/share/rpcd/acl.d/        权限声明
po/zh_Hans/trackferry.po          中文翻译
build-ipk.sh                      不依赖 Buildroot 的打包脚本（生成两个 ipk）
```

## 说明与限制

- 这是自用插件，不做兼容性承诺，也不保证维护节奏；有问题欢迎提 Issue / PR，随缘处理。
- 插件本身不包含 TrackFerry 二进制，下载和安装的是官方项目发布的文件。
- 启动时插件会对 `conf/data/cache` 做属主与权限对齐，并补齐上级目录缺失的搜索位，所以日志或系统里可能看到对上级目录的 `chmod +x` 操作。
