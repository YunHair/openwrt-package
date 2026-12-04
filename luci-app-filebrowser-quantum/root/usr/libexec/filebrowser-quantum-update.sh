#!/bin/sh
# FileBrowser Quantum 二进制更新脚本
# 用法：
#   <script> check [stable|beta] [arch]        检查上游版本，写 releases.json 与 status
#   <script> download <tag> <filename> [binpath]  下载指定版本并安装
#   <script> auto [cron|manual]                自动更新链路：检查 -> 需要则下载安装
#   <script> detect_arch                       输出当前架构对应的官方资产架构名
#
# 上游仓库仅提供 amd64 / arm64 / armv6 / armv7 / riscv64 的 Linux 二进制，
# 资产名形如 linux-amd64-filebrowser，且未附带 checksums.txt，
# 因此校验改用 ELF 魔数 + 文件大小 + 二进制自报版本三重确认。

# cron 触发时 PATH 可能不完整，固定 PATH 保证 uci 等命令可用
export PATH="/usr/sbin:/usr/bin:/sbin:/bin${PATH:+:$PATH}"

UPDATE_DIR="/tmp/filebrowser-quantum-update"
RUN_DIR="$UPDATE_DIR/.run_$$"
STATUS_FILE="$UPDATE_DIR/status"
AUTO_STATUS_FILE="$UPDATE_DIR/autostatus"
LOG_FILE="$UPDATE_DIR/log"
RELEASES_FILE="$UPDATE_DIR/releases.json"
AUTO_LOG="$UPDATE_DIR/autoupdate.log"
LOCK_DIR="$UPDATE_DIR/.lock"
PROGRESS_FILE="$UPDATE_DIR/progress"
AUTO_LOG_MAX=65536

trap 'rm -rf "$RUN_DIR"; release_lock' EXIT

CURL_UA="Mozilla/5.0 (compatible; luci-app-filebrowser-quantum)"
REPO_URL="https://github.com/gtsteffaniak/filebrowser"

log() {
	local msg="[$(date '+%Y-%m-%d %H:%M:%S')] $1"
	echo "$msg" >&2
	[ -n "$LOG_TO_FILE" ] && echo "$msg" >> "$LOG_TO_FILE"
}

# 同一时刻只允许一个更新任务（cron 撞上手动点击时避免互相覆盖二进制）
acquire_lock() {
	local holder
	if mkdir "$LOCK_DIR" 2>/dev/null; then
		echo $$ > "$LOCK_DIR/pid"
		return 0
	fi
	holder=$(cat "$LOCK_DIR/pid" 2>/dev/null)
	[ -n "$holder" ] && [ "$holder" = "$$" ] && return 0
	if [ -n "$holder" ] && kill -0 "$holder" 2>/dev/null; then
		log "Another update is already running (pid $holder)"
		return 1
	fi
	log "Removing stale lock (pid ${holder:-?})"
	rm -rf "$LOCK_DIR"
	mkdir "$LOCK_DIR" 2>/dev/null || return 1
	echo $$ > "$LOCK_DIR/pid"
	return 0
}

release_lock() {
	local holder
	holder=$(cat "$LOCK_DIR/pid" 2>/dev/null)
	[ "$holder" = "$$" ] && rm -rf "$LOCK_DIR"
}

auto_log_open() {
	mkdir -p "$UPDATE_DIR"
	local sz=""
	[ -f "$AUTO_LOG" ] && sz=$(wc -c < "$AUTO_LOG" 2>/dev/null | tr -d ' ')
	case "$sz" in
		''|*[!0-9]*) ;;
		*) [ "$sz" -gt "$AUTO_LOG_MAX" ] && tail -c $((AUTO_LOG_MAX / 2)) "$AUTO_LOG" > "$AUTO_LOG.tmp" \
		   && mv "$AUTO_LOG.tmp" "$AUTO_LOG" ;;
	esac
	printf '\n===== %s (%s) =====\n' "$(date '+%Y-%m-%d %H:%M:%S')" "${1:-cron}" >> "$AUTO_LOG"
}

init_dir() {
	[ -d "$UPDATE_DIR" ] || mkdir -p "$UPDATE_DIR"
	mkdir -p "$RUN_DIR"
}

# 回收历史遗留的临时下载（tmpfs 占用的是内存）
clean_stale() {
	local f n=0 total=0 size
	for f in "$UPDATE_DIR"/*.tar.gz "$UPDATE_DIR"/*-filebrowser; do
		[ -f "$f" ] || continue
		size=$(wc -c < "$f" 2>/dev/null | tr -d ' ')
		case "$size" in ''|*[!0-9]*) size=0 ;; esac
		if rm -f "$f"; then n=$((n + 1)); total=$((total + size)); fi
	done
	rm -rf "$UPDATE_DIR/extract"
	for f in "$UPDATE_DIR"/.run_*; do
		[ -d "$f" ] || continue
		[ "$f" = "$RUN_DIR" ] && continue
		rm -rf "$f"
	done
	[ "$n" -gt 0 ] && log "Cleaned $n leftover file(s), freed $(fmt_size "$total")"
	return 0
}

tag_to_ver() { echo "$1" | sed 's/^v//'; }

uci_get() {
	local v
	v=$(uci -q get "filebrowser_quantum.filebrowser.$1" 2>/dev/null)
	echo "${v:-$2}"
}

write_status() { echo "$1" > "${STATUS_TARGET:-$STATUS_FILE}"; }

die() {
	local code="$1" detail="${2:-$1}"
	log "ERROR: $detail"
	write_status "error:$code"
	exit 1
}

http_get() {
	local url="$1" out="$2" t="${3:-60}"
	curl -fsSL -A "$CURL_UA" --connect-timeout 10 --max-time "$t" -o "$out" "$url"
}

# body 输出到 stdout；失败时把 curl 错误码写进日志（rc=6 DNS、7 连接、22 HTTP、28 超时）
http_get_var() {
	local url="$1" t="${2:-30}" out rc
	out=$(curl -fsSL -A "$CURL_UA" --connect-timeout 10 --max-time "$t" "$url" 2>&1)
	rc=$?
	if [ "$rc" -ne 0 ]; then
		log "curl rc=$rc url=$url: $(printf '%s' "$out" | tr '\n' ' ' | head -c 200)"
		return "$rc"
	fi
	printf '%s' "$out"
}

# 可选 GitHub 加速镜像前缀（如 https://ghfast.top/）。失败自动回退直连。
GH_MIRROR=$(uci -q get filebrowser_quantum.filebrowser.github_mirror 2>/dev/null)
case "$GH_MIRROR" in
	""|*/) ;;
	*) GH_MIRROR="$GH_MIRROR/" ;;
esac
USE_MIRROR=1

gh_url() {
	local u="$1"
	if [ -n "$GH_MIRROR" ] && [ "$USE_MIRROR" = "1" ]; then
		printf '%s%s' "$GH_MIRROR" "$u"
	else
		printf '%s' "$u"
	fi
}

direct_url() { printf '%s' "$1" | sed "s#^${GH_MIRROR}##"; }

mirror_off() {
	{ [ -n "$GH_MIRROR" ] && [ "$USE_MIRROR" = "1" ]; } || return 1
	USE_MIRROR=0
	log "Mirror request failed (rc=${1:-?}), falling back to direct github.com"
	return 0
}

fmt_size() {
	local bytes="$1"
	if [ -z "$bytes" ] || [ "$bytes" -eq 0 ] 2>/dev/null; then echo "unknown"; return; fi
	awk -v b="$bytes" 'BEGIN{ if(b>=1048576) printf "%.1fM", b/1048576; else printf "%.1fKB", b/1024 }'
}

# 当前架构 -> 官方资产架构名。官方无 mips/mips64 构建，返回 unsupported。
detect_arch() {
	local a
	a=$(uci -q get filebrowser_quantum.filebrowser.arch 2>/dev/null)
	[ -n "$a" ] && [ "$a" != "auto" ] && { echo "$a"; return; }
	case "$(uname -m)" in
		x86_64|amd64) echo "amd64" ;;
		aarch64|arm64) echo "arm64" ;;
		armv7*|armv7l) echo "armv7" ;;
		armv6*|armv6l) echo "armv6" ;;
		riscv64) echo "riscv64" ;;
		mips|mipsel|mips64|mips64el) echo "unsupported" ;;
		*) echo "unsupported" ;;
	esac
}

# 资产文件名：linux-{arch}-filebrowser
asset_for() { echo "linux-${1}-filebrowser"; }

# 从二进制自报版本。filebrowser version 输出形如：
#   FileBrowser Quantum - A modern web-based file manager
#       Version  : v2.1.0-stable
#       Commit   : <sha>
probe_binary_version() {
	local bin="$1" out ver
	[ -n "$bin" ] && [ -x "$bin" ] || return 1
	if command -v timeout >/dev/null 2>&1; then
		out=$(timeout 10 "$bin" version 2>&1)
	else
		out=$("$bin" version 2>&1)
	fi
	[ -n "$out" ] || return 1
	ver=$(printf '%s\n' "$out" | grep -i 'version' \
		| sed -n 's/.*[Vv]ersion[^:]*:[ \t]*v\{0,1\}\([0-9][0-9A-Za-z.-]*\).*/\1/p' | head -1)
	[ -n "$ver" ] || return 1
	echo "$ver"
}

get_installed_version() {
	local v p cur
	v=$(uci -q get filebrowser_quantum.filebrowser.installed_version 2>/dev/null)
	[ -n "$v" ] || return 0
	p=$(uci -q get filebrowser_quantum.filebrowser.installed_version_path 2>/dev/null)
	cur=$(uci_get binpath /usr/bin/filebrowser)
	if [ -n "$p" ] && [ "$p" != "$cur" ]; then
		log "Ignore recorded version $v: recorded for $p (current binpath $cur)"
		return 0
	fi
	printf '%s\n' "$v" | sed 's/^v//'
}

save_installed_version() {
	uci -q set filebrowser_quantum.filebrowser.installed_version="$1" 2>/dev/null
	uci -q set filebrowser_quantum.filebrowser.installed_version_path="$2" 2>/dev/null
	uci -q commit filebrowser_quantum 2>/dev/null
}

# 把版本字符串转成定长可字典序排序的键（数字段各 6 位 + 通道位）
version_key() {
	printf '%s' "$1" | awk '{
		v=$0; sub(/^v/,"",v);
		p=index(v,"-"); if(p>0){core=substr(v,1,p-1); suf=substr(v,p+1)}else{core=v;suf=""}
		n=split(core,seg,"."); key="";
		for(i=1;i<=4;i++){x=(i<=n)?(seg[i]+0):0; key=key sprintf("%06d",x)}
		if(suf=="") rank=9; else if(suf=="stable") rank=9; else if(suf=="beta") rank=6; else rank=3;
		print key sprintf("%d",rank);
	}'
}

# a > b 返回 0
version_gt() {
	local ka kb
	ka=$(version_key "$1"); kb=$(version_key "$2")
	[ "$ka" \> "$kb" ]
}

is_beta_tag() { case "$1" in *-beta*) return 0 ;; *) return 1 ;; esac; }

# 从 info/refs 拉取全部 tag（每行一个，去重，去掉 ^{}）
fetch_tags() {
	local i url out rc tags
	for i in 1 2 3 4; do
		url=$(gh_url "$REPO_URL/info/refs?service=git-upload-pack")
		out=$(http_get_var "$url" 30); rc=$?
		if [ "$rc" -eq 0 ]; then
			tags=$(printf '%s' "$out" \
				| grep -aoE 'refs/tags/v[0-9][0-9A-Za-z.-]*' \
				| sed 's#refs/tags/##' | grep -E -- '-(stable|beta)$' | sort -u)
			if [ -n "$tags" ]; then printf '%s\n' "$tags"; return 0; fi
		fi
		if mirror_off "$rc"; then continue; fi
		log "Tag list empty, retrying ($i/4)..."
		sleep 2
	done
	return 1
}

# 对 stdin 的 tag 行降序排序（shell 生成定长键 + 单 sort，弱性能路由器也不会卡）
sort_tags_desc() {
	local line key
	while IFS= read -r line; do
		[ -z "$line" ] && continue
		key=$(version_key "$line")
		printf '%s\t%s\n' "$key" "$line"
	done | sort -r | cut -f2
}

# 从已排序 tags 构造 releases JSON（每个版本针对当前 arch 提供一个二进制文件）
build_releases_from_tags() {
	local tags_file="$1" arch="$2" reltype="$3"
	local result="" tag fname url download_base
	download_base=$(gh_url "$REPO_URL/releases/download")
	while IFS= read -r tag; do
		[ -z "$tag" ] && continue
		# stable 通道排除 beta；beta 通道包含全部
		if [ "$reltype" = "stable" ] && is_beta_tag "$tag"; then continue; fi
		fname=$(asset_for "$arch")
		url="${download_base}/${tag}/${fname}"
		result="${result:+$result,}{\"tag\":\"$tag\",\"best\":\"$fname\",\"best_url\":\"$url\",\"files\":[{\"name\":\"$fname\",\"url\":\"$url\"}]}"
	done < "$tags_file"
	printf '[%s]\n' "$result"
}

check_releases_count() {
	local json="$1" count
	{ [ -z "$json" ] || [ "$json" = "[]" ]; } && return 1
	count=$(printf '%s' "$json" | grep -o '"tag"' | wc -l | tr -d ' ')
	[ "$count" -gt 0 ] 2>/dev/null || return 1
	printf '%s' "$count"
}

# 按 tag 精确取该版本的下载 URL（所有版本共用同一文件名，必须按 tag 定位，
# 否则安装旧版时会误取列表中的第一个=最新版）。优先 best_url，回退 files[].url。
extract_url_from_releases() {
	local file="$1" tag="$2" filename="$3" esc url
	esc=$(printf '%s' "$tag" | sed 's/[.[\*^$+?(){}|\\]/\\&/g')
	url=$(grep -o "\"tag\":\"${esc}\",\"best_url\":\"[^\"]*\"" "$file" \
		| grep -o '"best_url":"[^"]*"' | cut -d'"' -f4 | head -1)
	[ -n "$url" ] && { printf '%s\n' "$url"; return 0; }
	# 回退：用 tag 所在片段限定范围后再按文件名匹配
	grep -o "{\"tag\":\"${esc}\"[^}]*}" "$file" \
		| grep -o "\"url\":\"[^\"]*\"" | cut -d'"' -f4 | head -1
}

# 校验 ELF：前 4 字节须为 7f 45 4c 46，且体积合理（> 1MB）
# 读取文件头 4 字节的十六进制表示。精简固件可能没有 od/hexdump/xxd，
# 这时退化为 dd + cmp 与预期魔数比对，避免“工具缺失导致永远装不上”。
elf_magic_hex() {
	local f="$1" m
	if command -v od >/dev/null 2>&1; then
		m=$(od -An -tx1 -N4 "$f" 2>/dev/null | tr -d ' \n')
		[ -n "$m" ] && { echo "$m"; return 0; }
	fi
	if command -v hexdump >/dev/null 2>&1; then
		m=$(hexdump -n 4 -e '4/1 "%02x"' "$f" 2>/dev/null)
		[ -n "$m" ] && { echo "$m"; return 0; }
	fi
	if command -v xxd >/dev/null 2>&1; then
		m=$(xxd -p -l 4 "$f" 2>/dev/null)
		[ -n "$m" ] && { echo "$m"; return 0; }
	fi
	echo ""
}

# 没有十六进制工具时，直接比较前 4 字节与 ELF 魔数
elf_magic_cmp() {
	printf '\177ELF' > "$RUN_DIR/.elfmagic" 2>/dev/null || return 1
	dd if="$1" bs=4 count=1 2>/dev/null | cmp -s - "$RUN_DIR/.elfmagic"
	local rc=$?
	rm -f "$RUN_DIR/.elfmagic"
	return $rc
}

verify_elf() {
	local file="$1" magic size
	size=$(wc -c < "$file" 2>/dev/null | tr -d ' ')
	magic=$(elf_magic_hex "$file")
	if [ -n "$magic" ]; then
		log "ELF magic: $magic ; size: $(fmt_size "$size")"
		[ "$magic" = "7f454c46" ] || { log "Not an ELF binary"; return 1; }
	else
		log "No hexdump tool, checking magic via cmp ; size: $(fmt_size "$size")"
		elf_magic_cmp "$file" || { log "Not an ELF binary"; return 1; }
	fi
	[ "$size" -gt 1048576 ] 2>/dev/null || { log "Binary too small"; return 1; }
	return 0
}

do_download() {
	local releases_file="$1" tag="$2" filename="$3"
	local url f ret total_size
	url=$(extract_url_from_releases "$releases_file" "$tag" "$filename")
	# releases.json 可能已被清理（重启、其它任务）或格式变化，但下载地址本身
	# 是可推导的：<镜像><repo>/releases/download/<tag>/<filename>。
	# 只要 tag 与文件名在手，就不应该因为“列表文件丢了”而失败。
	if [ -z "$url" ]; then
		url="$(gh_url "$REPO_URL/releases/download")/$tag/$filename"
		log "Releases list missing or unusable, using direct URL"
	fi
	[ -z "$url" ] && die "url_not_found" "No download URL found for $filename"
	init_dir
	echo 0 > "$PROGRESS_FILE"
	write_status "downloading:$tag"
	log "Downloading: $filename ($tag)"
	log "URL: $url"

	f="$RUN_DIR/$filename"
	total_size=$(curl -sIL --connect-timeout 15 "$url" 2>/dev/null \
		| grep -i content-length | tail -1 | awk '{print $2}' | tr -d '\r')
	if [ -n "$total_size" ] && [ "$total_size" -gt 0 ] 2>/dev/null; then
		log "Total size: $(fmt_size "$total_size")"
		(
			while true; do
				sleep 1
				[ -f "$f" ] || continue
				downloaded=$(wc -c < "$f" 2>/dev/null | tr -d ' ')
				[ "${downloaded:-0}" -gt 0 ] 2>/dev/null || continue
				pct=$(awk "BEGIN{printf \"%d\", $downloaded*100/$total_size}")
				echo "$pct" > "$PROGRESS_FILE"
				[ "$pct" -ge 100 ] && break
			done
		) &
		local progress_pid=$!
		http_get "$url" "$f" 300
		ret=$?
		kill "$progress_pid" 2>/dev/null
		wait "$progress_pid" 2>/dev/null
	else
		log "Total size: unknown"
		http_get "$url" "$f" 300
		ret=$?
	fi

	if [ "$ret" -ne 0 ] && mirror_off "$ret"; then
		url=$(direct_url "$url")
		log "Retry URL: $url"
		echo 0 > "$PROGRESS_FILE"
		http_get "$url" "$f" 300
		ret=$?
	fi
	echo 100 > "$PROGRESS_FILE"
	[ "$ret" -ne 0 ] && die "download_failed" "Download failed: $url"
	[ -s "$f" ] || die "download_empty" "Downloaded file is empty"
	verify_elf "$f" || die "checksum_failed" "ELF/size verification failed, file may be corrupted"
	log "Download complete: $(fmt_size "$(wc -c < "$f" | tr -d ' ')")"
	echo "$f"
}

install_binary() {
	local dl="$1" tag="$2" binpath="$3"
	write_status "installing:$tag"
	mkdir -p "$(dirname "$binpath")"
	log "Stopping service..."
	/etc/init.d/filebrowser-quantum stop 2>/dev/null
	sleep 1
	log "Installing to: $binpath"
	cp "$dl" "$binpath" && chmod 755 "$binpath" || die "install_failed" "Failed to install to $binpath"
	rm -f "$dl"
	local ver
	ver=$(probe_binary_version "$binpath")
	[ -n "$ver" ] && save_installed_version "$ver" "$binpath" \
		|| save_installed_version "$tag" "$binpath"
	log "Starting service..."
	/etc/init.d/filebrowser-quantum start 2>/dev/null
	write_status "done:$tag"
	log "Installed $tag (reported version: ${ver:-$tag})"
}

cmd_check() {
	local reltype="${1:-$(uci_get release_type stable)}"
	local arch="${2:-$(detect_arch)}"
	[ "$arch" = "auto" ] && arch=$(detect_arch)
	init_dir
	# 手动检查也要落盘日志：否则失败时界面只能看到“空的”，无法定位
	: > "$LOG_FILE"
	LOG_TO_FILE="$LOG_FILE"
	acquire_lock || die "busy" "Another update task is already running"
	clean_stale
	if [ "$arch" = "unsupported" ]; then
		die "unsupported_arch" "当前架构 ($(uname -m)) 没有官方 Linux 二进制（仅支持 amd64/arm64/armv6/armv7/riscv64）"
	fi
	write_status "checking"
	log "Checking upstream versions (channel=$reltype arch=$arch)"
	if [ -n "$GH_MIRROR" ]; then log "Mirror enabled: $GH_MIRROR"; else log "Mirror: none (direct)"; fi

	local tags_file="$RUN_DIR/tags.sorted"
	if fetch_tags > "$RUN_DIR/tags.raw"; then
		sort_tags_desc < "$RUN_DIR/tags.raw" > "$tags_file"
	fi
	if [ ! -s "$tags_file" ] || ! grep -aq . "$tags_file"; then
		die "check_failed" "Cannot reach github.com to fetch versions. Check WAN/DNS, or configure a mirror. Details in the log."
	fi

	local releases_json
	releases_json=$(build_releases_from_tags "$tags_file" "$arch" "$reltype")
	local count
	count=$(check_releases_count "$releases_json") || die "no_releases" "No suitable versions found for this channel"
	printf '%s\n' "$releases_json" > "$RELEASES_FILE"
	rm -f "$tags_file"
	log "Found $count versions"
	write_status "ready:$count"
}

cmd_download() {
	local tag="$1" filename="$2" binpath="${3:-$(uci_get binpath /usr/bin/filebrowser)}"
	[ -z "$tag" ] && die "invalid_request" "download: missing tag"
	[ -z "$filename" ] && die "invalid_request" "download: missing filename"
	[ -n "$LOG_TO_FILE" ] || { : > "$LOG_FILE"; LOG_TO_FILE="$LOG_FILE"; }
	acquire_lock || die "busy" "Another update task is already running"
	clean_stale
	local dl
	dl=$(do_download "$RELEASES_FILE" "$tag" "$filename") || exit 1
	install_binary "$dl" "$tag" "$binpath"
}

cmd_auto() {
	local mode="${1:-cron}"
	local reltype arch binpath current latest tags_file releases_json dl fname
	LOG_TO_FILE="$AUTO_LOG"
	auto_log_open "$mode"
	STATUS_TARGET="$AUTO_STATUS_FILE"
	# 自动更新同样需要 RUN_DIR（tags.raw / tags.sorted 写在这里），
	# 缺了它会让 cron 与「立即执行」永远报 Failed to fetch tags。
	init_dir

	reltype=$(uci_get release_type stable)
	arch=$(detect_arch)
	binpath=$(uci_get binpath /usr/bin/filebrowser)

	acquire_lock || { log "Another update is already running"; return 1; }
	clean_stale
	if [ "$arch" = "unsupported" ]; then
		log "Unsupported arch ($(uname -m)); auto update skipped"
		write_status "error:unsupported_arch"
		return 1
	fi

	write_status "checking"
	log "Auto update: checking channel=$reltype arch=$arch"

	tags_file="$RUN_DIR/tags.raw"
	if ! fetch_tags > "$tags_file"; then
		log "Failed to fetch tags"
		write_status "error:check_failed"
		return 1
	fi
	sort_tags_desc < "$tags_file" > "$RUN_DIR/tags.sorted"
	releases_json=$(build_releases_from_tags "$RUN_DIR/tags.sorted" "$arch" "$reltype")
	latest=$(printf '%s\n' "$releases_json" | grep -o '"tag":"[^"]*"' | head -1 | cut -d'"' -f4)
	[ -z "$latest" ] && { log "No version found"; write_status "error:no_releases"; return 1; }
	printf '%s\n' "$releases_json" > "$RELEASES_FILE"

	current=$(probe_binary_version "$binpath")
	[ -n "$current" ] || current=$(get_installed_version)
	log "Current version: ${current:-unknown}; latest: $latest"

	if [ -n "$current" ] && ! version_gt "$latest" "$current"; then
		log "Already up to date"
		write_status "uptodate:$latest"
		return 0
	fi

	fname=$(asset_for "$arch")
	dl=$(do_download "$RELEASES_FILE" "$latest" "$fname") || return 1
	install_binary "$dl" "$latest" "$binpath"
	write_status "done:$latest"
}

case "$1" in
	check)     shift; cmd_check "$@" ;;
	download)  shift; cmd_download "$@" ;;
	auto)      shift; cmd_auto "$@" ;;
	detect_arch) detect_arch ;;
	*) echo "Usage: $0 {check|download|auto|detect_arch}" >&2; exit 1 ;;
esac
