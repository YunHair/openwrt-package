#!/usr/bin/env bash
# 修复从 kiddin9/op-packages 同步过来的 luci-app-unblockneteasemusic
#
# 问题：OpenWrt 中 /var/run 是指向 /tmp/run 的软链接，rpcd 的 ACL 按真实路径校验；
#       上游 ACL 只放行了 /var/run/unblockneteasemusic/run.log，
#       导致 LuCI 页面读取运行日志时显示错误。
# 处理：在 LuCI ACL 的 "read" -> "file" 列表中放行两个日志路径。
# 特性：幂等，可重复执行；由 .github/workflows/autosync.yml 在同步后自动调用。

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ACL_FILE="$REPO_ROOT/luci-app-unblockneteasemusic/root/usr/share/rpcd/acl.d/luci-app-unblockneteasemusic.json"

if [ ! -f "$ACL_FILE" ]; then
    echo "[fix.sh] 未找到 ACL 文件: $ACL_FILE" >&2
    exit 1
fi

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

# /var/run/unblockneteasemusic/run.log 为页面读取路径，
# /tmp/run/unblockneteasemusic/run.log 为其真实路径（rpcd 校验用）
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

echo "[fix.sh] LuCI ACL 已放行运行日志路径:"
echo '  "/var/run/unblockneteasemusic/run.log": [ "read" ]'
echo '  "/tmp/run/unblockneteasemusic/run.log": [ "read" ]'
