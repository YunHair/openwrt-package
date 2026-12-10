include $(TOPDIR)/rules.mk

LUCI_TITLE:=LuCI app for FileBrowser Quantum
LUCI_DEPENDS:=+luci-base +curl +ca-certificates +ucode +ucode-mod-fs
LUCI_PKGARCH:=all

PKG_NAME:=luci-app-filebrowser-quantum
PKG_VERSION:=1.1.1
PKG_RELEASE:=1
PKG_PO_VERSION:=$(PKG_VERSION)

LUCI_MINIFY_JS:=0
LUCI_MINIFY_CSS:=0

# 把插件版本写进前端常量，界面「关于」区展示，便于确认 ipk 与脚本是否配套
define Build/Prepare/$(PKG_NAME)
	$(SED) "s/^var FBQ_ASSET_VERSION = '[^']*';/var FBQ_ASSET_VERSION = '$(PKG_VERSION)-r$(PKG_RELEASE)';/" \
		$(PKG_BUILD_DIR)/htdocs/luci-static/resources/filebrowserquantum/common.js
endef

include $(TOPDIR)/feeds/luci/luci.mk

define Package/$(PKG_NAME)/conffiles
/etc/config/filebrowser_quantum
endef

define Package/$(PKG_NAME)/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
INITD=/etc/init.d
INIT=$${INITD}/filebrowser-quantum
RC_FLAG=/tmp/fbq-rc-was-enabled

# 老版本配置迁移占位：当前版本为首个公开发布，无需迁移历史配置。
# 若 config 文件缺失则初始化一个最小可用配置。
if [ ! -f /etc/config/filebrowser_quantum ]; then
	mkdir -p /etc/config
	cat > /etc/config/filebrowser_quantum <<'EOF'

config filebrowser 'filebrowser'
	option enabled '0'
	option port '8080'
	option binpath '/usr/bin/filebrowser'
	option configdir '/etc/filebrowser'
	option source_path '/mnt'
	option arch 'auto'
	option release_type 'stable'
	option respawn_threshold '3600'
	option respawn_timeout '30'
	option respawn_retry '5'
	option delay '60'
	option auto_update '0'
	option update_interval '7'
	option update_time '03:00'
	option update_cron ''
	option github_mirror ''
	option installed_version ''
	option theme 'auto'
	option bg '1'
	option default_password 'admin888'

EOF
fi

# 开机自启（rc.d 链接）必须在升级后原样保留：
# prerm 在升级时会把升级前的自启状态写入 RC_FLAG，这里据此恢复。
# 绝不能像旧版那样「升级时跳过 enable」——那会让 rc.d 链接在升级后永久消失，
# 表现为路由器重启后服务不再启动、启动项里显示已禁用。
if [ "$${PKG_UPGRADE}" = "1" ]; then
	if [ -f "$${RC_FLAG}" ]; then
		[ "$$(cat "$${RC_FLAG}" 2>/dev/null)" = "1" ] && \
			$${INIT} enable >/dev/null 2>&1 || true
	else
		# 从旧版（r2 及更早）升级：旧 prerm 无条件 disable 且不会写标记。
		# 此时无法读取升级前的真实意图，默认恢复自启，避免服务在重启后失效。
		$${INIT} enable >/dev/null 2>&1 || true
	fi
	rm -f "$${RC_FLAG}"
else
	# 首次安装：按设计建立开机自启并拉起服务
	$${INIT} enable >/dev/null 2>&1 || true
	( setsid "$${INIT}" start >/dev/null 2>&1 & )
fi

# 清理历史遗留的临时下载，避免 tmpfs 长期占用
rm -f /tmp/filebrowser-quantum-update/*.tar.gz 2>/dev/null
rm -rf /tmp/filebrowser-quantum-update/extract /tmp/filebrowser-quantum-update/.run_* 2>/dev/null

$${INITD}/rpcd reload >/dev/null 2>&1 || true
rm -rf /tmp/luci-*
exit 0
endef

define Package/$(PKG_NAME)/prerm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
INIT=/etc/init.d/filebrowser-quantum
RC_FLAG=/tmp/fbq-rc-was-enabled

# 关键：升级 / 重装时 opkg 也会调用 prerm，绝不能在这里 disable 开机自启。
# opkg 在升级时会设置 PKG_UPGRADE=1；此时仅记录当前自启状态、停服务，
# 由 postinst 升级后按 RC_FLAG 原样恢复。
if [ "$${PKG_UPGRADE}" = "1" ]; then
	if [ -e "/etc/rc.d/S99filebrowser-quantum" ] || [ -e "/etc/rc.d/S50filebrowser-quantum" ] || \
	   ls /etc/rc.d/*filebrowser-quantum >/dev/null 2>&1; then
		echo 1 > "$${RC_FLAG}"
	else
		echo 0 > "$${RC_FLAG}"
	fi
	$${INIT} stop >/dev/null 2>&1 || true
	rm -rf /tmp/luci-*
	exit 0
fi

# 真正卸载：才做完整清理（停服务、取消开机自启、移除自动更新 cron）
/usr/libexec/filebrowser-quantum-package.sh uninstall "$$@" >/dev/null 2>&1 || true
rm -rf /tmp/luci-*
exit 0
endef

define Package/$(PKG_NAME)/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
KEEP_FILE=/tmp/fbq-luci-app-keep
if [ -f "$${KEEP_FILE}" ]; then
	echo ""
	echo "luci-app-filebrowser-quantum 已卸载。下列内容按设计保留，未删除："
	while IFS= read -r keep; do
		[ -n "$${keep}" ] && echo "  $${keep}"
	done < "$${KEEP_FILE}"
	echo "  /etc/config/filebrowser_quantum"
	echo "如需彻底清理，请自行删除以上路径。"
	echo ""
	rm -f "$${KEEP_FILE}"
fi
/etc/init.d/rpcd reload >/dev/null 2>&1 || true
rm -rf /tmp/luci-*
exit 0
endef

$(eval $(call BuildPackage,$(PKG_NAME)))
