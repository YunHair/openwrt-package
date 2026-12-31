#!/bin/sh
# Build OpenWrt ipk packages in the new gzip-compressed tar format used by opkg:
#   <pkg>.ipk = gzip tar containing ./debian-binary, ./data.tar.gz, ./control.tar.gz
#
# Produces two packages:
#   1. luci-app-trackferry_<ver>-<rel>_all.ipk       (English base app)
#   2. luci-i18n-trackferry-zh-cn_<ver>-<rel>_all.ipk (Simplified Chinese translation)
#
# No OpenWrt Buildroot required; run directly on Linux / macOS / Git Bash.
set -e

BASE="$(cd "$(dirname "$0")" && pwd)"
VER="$(sed -n 's/^PKG_VERSION:=//p' "$BASE/Makefile" | head -n 1)"
TMP="$BASE/.ipk-build.$$"
rm -rf "$TMP" 2>/dev/null || true
mkdir -p "$TMP"
trap 'rm -rf "$TMP"' EXIT INT TERM

POSTINST='#!/bin/sh
[ -n "${IPKG_INSTROOT}" ] && exit 0
# 立即执行初始化/迁移脚本（首次安装生成配置，升级仅补缺失项，不覆盖用户设置）
if [ -f /etc/uci-defaults/99-trackferry ]; then
	( . /etc/uci-defaults/99-trackferry )
	rm -f /etc/uci-defaults/99-trackferry
fi
rm -f /tmp/luci-indexcache.*
rm -rf /tmp/luci-modulecache/
/etc/init.d/rpcd reload 2>/dev/null
# 服务处于运行/崩溃保护/启动中时重启一次，使新守护进程逻辑立即生效并接管仍在运行的二进制
if [ -x /etc/init.d/trackferry ]; then
	st="$(cat /var/run/trackferry/state 2>/dev/null)"
	case "$st" in
		running|crashed|starting)
			/etc/init.d/trackferry restart >/dev/null 2>&1 || true ;;
	esac
fi
exit 0
'

PRERM='#!/bin/sh
[ -n "${IPKG_INSTROOT}" ] && exit 0
rm -f /tmp/luci-indexcache.*
rm -rf /tmp/luci-modulecache/
exit 0
'

# $1 = output ipk, $2 = control template, $3 = data dir
pack_ipk() {
	out="$1"
	ctrl_tpl="$2"
	data="$3"
	work="$TMP/$(basename "$out" .ipk)"
	mkdir -p "$work/CTRL" "$work/OUT"

	# Normalize permissions (opkg applies archived modes to existing dirs too)
	find "$data" -type d | while IFS= read -r f; do chmod 0755 "$f"; done
	find "$data" -type f \( -name '*.sh' -o -name 'trackferry-*' -o -path '*/init.d/*' -o -path '*/uci-defaults/*' \) | \
		while IFS= read -r f; do chmod 0755 "$f"; done
	find "$data" -type f ! -perm -0111 | while IFS= read -r f; do chmod 0644 "$f"; done
	if [ "$(id -u)" -eq 0 ]; then chown -R 0:0 "$data"; fi

	size="$(du -sk "$data" | awk '{print $1 * 1024}')"
	grep -v '^Installed-Size:' "$ctrl_tpl" > "$work/CTRL/control"
	printf 'Installed-Size: %s\n' "$size" >> "$work/CTRL/control"
	printf '2.0\n' > "$work/debian-binary"
	printf '%s' "$POSTINST" > "$work/CTRL/postinst"
	printf '%s' "$PRERM" > "$work/CTRL/prerm"
	chmod 0755 "$work/CTRL/postinst" "$work/CTRL/prerm"

	# Inner gzip-compressed tars with ./ member prefixes (opkg requirement)
	(cd "$work/CTRL" && tar -czf "$work/control.tar.gz" .)
	(cd "$data" && tar -czf "$work/data.tar.gz" .)

	# Outer gzip-compressed tar (NOT an ar archive)
	(cd "$work" && tar -czf "$out" ./debian-binary ./data.tar.gz ./control.tar.gz)

	echo "Built: $(basename "$out")"
	ls -lh "$out"
}

# ---------------------------------------------------------------------------
# 1. English base package: luci-app-trackferry
# ---------------------------------------------------------------------------
MAIN_DATA="$TMP/main-data"
mkdir -p "$MAIN_DATA/www"
cp -pR "$BASE/root/." "$MAIN_DATA/"
cp -pR "$BASE/htdocs/." "$MAIN_DATA/www/"
if [ -d "$BASE/luasrc" ]; then
	mkdir -p "$MAIN_DATA/usr/lib/lua/luci"
	cp -pR "$BASE/luasrc/." "$MAIN_DATA/usr/lib/lua/luci/"
fi
pack_ipk "$BASE/luci-app-trackferry_${VER}_all.ipk" \
	"$BASE/control/control" "$MAIN_DATA"

# ---------------------------------------------------------------------------
# 2. Simplified Chinese translation: luci-i18n-trackferry-zh-cn
# ---------------------------------------------------------------------------
ZH_DATA="$TMP/zh-cn-data"
mkdir -p "$ZH_DATA/etc/uci-defaults" "$ZH_DATA/usr/lib/lua/luci/i18n"
printf "%s\n" "uci set luci.languages.zh_cn='简体中文 (Simplified Chinese)'; uci commit luci" \
	> "$ZH_DATA/etc/uci-defaults/luci-i18n-trackferry-zh-cn"

if command -v po2lmo >/dev/null 2>&1; then
	po2lmo "$BASE/po/zh_Hans/trackferry.po" "$ZH_DATA/usr/lib/lua/luci/i18n/trackferry.zh-cn.lmo"
elif command -v python3 >/dev/null 2>&1; then
	python3 "$BASE/po2lmo.py" "$BASE/po/zh_Hans/trackferry.po" "$ZH_DATA/usr/lib/lua/luci/i18n/trackferry.zh-cn.lmo"
else
	echo "ERROR: po2lmo or python3 required to compile translation" >&2
	exit 1
fi

pack_ipk "$BASE/luci-i18n-trackferry-zh-cn_${VER}_all.ipk" \
	"$BASE/control/zh-cn.control" "$ZH_DATA"
