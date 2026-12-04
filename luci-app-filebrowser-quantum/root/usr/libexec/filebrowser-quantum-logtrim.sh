#!/bin/sh
# 运行日志守卫：tmpfs 上的日志超过 512KB 时只保留最后 256KB。
# 由 init.d 作为 procd 第二实例拉起，随服务启停。
LOGFILE="${1:-/tmp/filebrowser-quantum-update/filebrowser-start.log}"
MAX=$((512 * 1024))
KEEP=$((256 * 1024))

log() { logger -t filebrowser-quantum -p daemon.info "$1"; }

[ -n "$LOGFILE" ] || exit 0

log "log trim guard started for $LOGFILE"

while true; do
	sleep 30
	[ -f "$LOGFILE" ] || continue
	sz=$(wc -c < "$LOGFILE" 2>/dev/null | tr -d ' ')
	case "$sz" in
		''|*[!0-9]*) continue ;;
	esac
	if [ "$sz" -gt "$MAX" ]; then
		if tail -c "$KEEP" "$LOGFILE" > "$LOGFILE.trim" 2>/dev/null; then
			mv "$LOGFILE.trim" "$LOGFILE"
			log "log trimmed: $sz -> $KEEP bytes"
		fi
	fi
done
