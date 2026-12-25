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
