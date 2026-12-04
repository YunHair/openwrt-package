include $(TOPDIR)/rules.mk

LUCI_TITLE:=LuCI app for FileBrowser Quantum
LUCI_DEPENDS:=+luci-base +curl +ca-certificates +ucode +ucode-mod-fs
LUCI_PKGARCH:=all

PKG_NAME:=luci-app-filebrowser-quantum
PKG_VERSION:=1.1
PKG_RELEASE:=2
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
MARKER=/tmp/fbq-luci-app-upgrade
UPGRADE_MARKER=/tmp/fbq-luci-app-upgrade-flag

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

if [ "$${PKG_UPGRADE}" = "1" ] || [ -e "$${UPGRADE_MARKER}" ]; then
	rm -f "$${UPGRADE_MARKER}"
else
	$${INITD}/filebrowser-quantum enable >/dev/null 2>&1 || true
	( setsid "$${INITD}/filebrowser-quantum" start >/dev/null 2>&1 & )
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
