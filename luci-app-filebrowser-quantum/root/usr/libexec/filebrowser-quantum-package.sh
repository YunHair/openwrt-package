#!/bin/sh
# 卸载辅助脚本：停服务、取消开机自启、移除自动更新 crontab；
# 二进制、配置目录、UCI 配置按设计保留，绝不删除用户数据。
ACTION="${1:-uninstall}"
KEEP_FILE=/tmp/fbq-luci-app-keep
PURGE_LIST=/tmp/fbq-luci-app-purge
CRON_FILE=/etc/crontabs/root
CRON_TAG=luci-app-filebrowser-quantum-autoupdate

uci_get() {
	local v
	v=$(uci -q get "filebrowser_quantum.filebrowser.$1" 2>/dev/null)
	echo "${v:-$2}"
}

case "$ACTION" in
	uninstall)
		# 记录将被保留的路径，供 postrm 打印提示
		: > "$KEEP_FILE"
		: > "$PURGE_LIST"
		binpath=$(uci_get binpath /usr/bin/filebrowser)
		configdir=$(uci_get configdir /etc/filebrowser)
		[ -e "$binpath" ] && echo "$binpath" >> "$KEEP_FILE"
		[ -d "$configdir" ] && echo "$configdir" >> "$KEEP_FILE"

		/etc/init.d/filebrowser-quantum stop >/dev/null 2>&1
		/etc/init.d/filebrowser-quantum disable >/dev/null 2>&1
		pkill -f "$binpath" >/dev/null 2>&1

		[ -f "$CRON_FILE" ] && sed -i "/${CRON_TAG}/d" "$CRON_FILE" 2>/dev/null
		/etc/init.d/cron restart >/dev/null 2>&1
		rm -rf /tmp/filebrowser-quantum-update
		;;
	*)
		;;
esac
exit 0
