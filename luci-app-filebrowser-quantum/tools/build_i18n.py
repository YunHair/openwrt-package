#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从 po 源文件编译 LuCI 标准 lmo 语言包（不修改任何源码）。

产物：build/lmo/filebrowserquantum.zh-cn.lmo
该文件由 tools/build_pkg.py 装入独立的 luci-i18n-filebrowser-quantum-zh-cn 包；
主包只含英文原文，不内嵌中文，符合 LuCI 的 i18n 分包惯例。

用法： python3 tools/build_i18n.py
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

from po2lmo import parse_po, build, verify       # noqa: E402

PO = os.path.join(ROOT, 'po/zh_Hans/filebrowserquantum.po')
OUT_DIR = os.path.join(ROOT, 'build', 'lmo')
LMO = os.path.join(OUT_DIR, 'filebrowserquantum.zh-cn.lmo')


def load_pairs():
    with open(PO, encoding='utf-8') as f:
        return sorted((m, t) for m, t in parse_po(f.read()) if m and t and m != t)


def main():
    pairs = load_pairs()
    lmo, n = build(pairs)
    verify(lmo, pairs)
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(LMO, 'wb') as f:
        f.write(lmo)
    print('中文词条: %d' % n)
    print('lmo 已生成: %s (%d 字节)' % (os.path.relpath(LMO, ROOT), len(lmo)))


if __name__ == '__main__':
    main()
