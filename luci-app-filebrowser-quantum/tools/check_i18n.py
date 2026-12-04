#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""检查前端文案与 po 词表的一致性。

扫描 htdocs 下所有 JS 里的 T('...') / C.T('...') 调用，
与 po/zh_Hans/filebrowserquantum.po 的 msgid 集合比对，
列出「代码里有、词表里没有」的文案（这些会显示英文）。

用法：
    python3 tools/check_i18n.py            # 只报告
    python3 tools/check_i18n.py --strict   # 有缺失时返回非 0

注意：路径、URL、纯数字等无需翻译的字符串会由白名单过滤。
"""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PO = os.path.join(ROOT, 'po', 'zh_Hans', 'filebrowserquantum.po')
SRC_DIRS = [
    os.path.join(ROOT, 'htdocs', 'luci-static', 'resources'),
]

# 调用形式：T('x') / C.T('x') / fmt(T('x'), ...)
CALL_RE = re.compile(r"(?:\bC\.)?\bT\(\s*'((?:[^'\\]|\\.)*)'\s*\)")

# 无需翻译：路径 / URL / 纯符号
SKIP_RE = re.compile(r'^(/|https?://|[-\s./:%]+)$')


def strip_comments(src):
    """去掉 // 行注释与 /* */ 块注释，避免把示例文案当成实际调用。"""
    src = re.sub(r'/\*.*?\*/', '', src, flags=re.S)
    out = []
    for line in src.split('\n'):
        # 保留字符串里的 //，这里只处理行首为注释的情况
        if line.lstrip().startswith('//'):
            out.append('')
        else:
            out.append(line)
    return '\n'.join(out)


def load_msgids():
    ids = set()
    if not os.path.exists(PO):
        return ids
    text = open(PO, encoding='utf-8').read()
    for m in re.finditer(r'msgid\s+"((?:[^"\\]|\\.)*)"', text):
        raw = m.group(1)
        if raw == '':
            continue
        val = raw.replace('\\"', '"').replace('\\n', '\n').replace('\\\\', '\\')
        ids.add(val)
    return ids


def scan_js():
    found = {}
    for base in SRC_DIRS:
        for dirpath, _, files in os.walk(base):
            for fn in files:
                if not fn.endswith('.js'):
                    continue
                path = os.path.join(dirpath, fn)
                src = strip_comments(open(path, encoding='utf-8').read())
                rel = os.path.relpath(path, ROOT)
                for m in CALL_RE.finditer(src):
                    s = m.group(1)
                    s = s.replace("\\'", "'").replace('\\"', '"')
                    if not s.strip() or SKIP_RE.match(s):
                        continue
                    found.setdefault(s, set()).add(rel)
    return found


def main():
    strict = '--strict' in sys.argv
    ids = load_msgids()
    used = scan_js()
    missing = {k: v for k, v in used.items() if k not in ids}

    print('po 词条: %d   代码文案: %d' % (len(ids), len(used)))
    if not missing:
        print('OK  所有代码文案都有中文翻译')
        return 0

    print('\n缺少翻译 %d 条（界面会显示英文）:' % len(missing))
    for k in sorted(missing):
        print('  %-70s  %s' % (repr(k), ', '.join(sorted(missing[k]))))
    return 1 if strict else 0


if __name__ == '__main__':
    sys.exit(main())
