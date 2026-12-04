#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
LMO 独立校验器（回归防线）。

背景：本项目的 po2lmo.py 曾把 SFH 哈希末尾两步的 `+=` 误写成 `^=`，
      导致 lmo 里每条索引的 key_id 全部算错 —— 文件本身结构完全合法、
      自洽校验也能通过，但真实 LuCI 前端一条都查不到，界面表现为「全英文」。

教训：**用同一个实现生成、再用同一个实现校验，永远发现不了哈希错误。**
      因此这里刻意不复用 po2lmo.sfh_hash，而是把 LuCI 前端
      `luci-static/resources/cbi.js` 里的 sfh() 逐行移植一份独立实现，
      两者互为参照。

用法：
    python3 tools/verify_lmo.py <file.lmo> <file.po>
退出码 0 表示 lmo 可被真实前端正确查表。
"""
import json
import re
import struct
import sys

MASK = 0xFFFFFFFF


# --------------------------------------------------------------------------- #
# 独立实现：移植自 luci-base htdocs/luci-static/resources/cbi.js 的 sfh()
# 刻意与 po2lmo.py 的写法不同（这里用列表模拟字节流 + 显式 32 位截断）
# --------------------------------------------------------------------------- #
def _utf8_bytes(s):
    b = []
    for ch in s:
        o = ord(ch)
        if o <= 0x7F:
            b.append(o)
        elif o <= 0x7FF:
            b += [((o >> 6) & 0x1F) | 0xC0, (o & 0x3F) | 0x80]
        elif o <= 0xFFFF:
            b += [((o >> 12) & 0x0F) | 0xE0, ((o >> 6) & 0x3F) | 0x80, (o & 0x3F) | 0x80]
        else:
            b += [((o >> 18) & 0x07) | 0xF0, ((o >> 12) & 0x3F) | 0x80,
                  ((o >> 6) & 0x3F) | 0x80, (o & 0x3F) | 0x80]
    return b


def _u16(b, o):
    return ((b[o + 1] << 8) + b[o]) & MASK


def _s8(v):
    return v - 256 if v > 127 else v


def cbi_sfh(s):
    """返回 8 位十六进制字符串，与浏览器端 TR 表的键完全一致。"""
    if s is None or s == '':
        return None
    b = _utf8_bytes(s)
    if not b:
        return None

    h = len(b) & MASK
    n = len(b) >> 2
    off = 0
    for _ in range(n):
        h = (h + _u16(b, off)) & MASK
        tmp = (((_u16(b, off + 2) << 11) & MASK) ^ h) & MASK
        h = (((h << 16) & MASK) ^ tmp) & MASK
        h = (h + (h >> 11)) & MASK
        off += 4

    rem = len(b) & 3
    if rem == 3:
        h = (h + _u16(b, off)) & MASK
        h = (h ^ ((h << 16) & MASK)) & MASK
        h = (h ^ ((_s8(b[off + 2]) << 18) & MASK)) & MASK
        h = (h + (h >> 11)) & MASK
    elif rem == 2:
        h = (h + _u16(b, off)) & MASK
        h = (h ^ ((h << 11) & MASK)) & MASK
        h = (h + (h >> 17)) & MASK
    elif rem == 1:
        h = (h + _s8(b[off])) & MASK
        h = (h ^ ((h << 10) & MASK)) & MASK
        h = (h + (h >> 1)) & MASK

    h = (h ^ ((h << 3) & MASK)) & MASK
    h = (h + (h >> 5)) & MASK
    h = (h ^ ((h << 4) & MASK)) & MASK
    h = (h + (h >> 17)) & MASK
    h = (h ^ ((h << 25) & MASK)) & MASK
    h = (h + (h >> 6)) & MASK
    return '%08x' % h


def trimws(s):
    """与 cbi.js 的 trimws() 等同：去首尾空白、内部连续空白折成一个空格。"""
    return re.sub(r'[ \t\n]+', ' ', str(s)).strip()


def lookup_key(msgid, ctx=None):
    k = (trimws(ctx) + '\u0001' if ctx is not None else '') + trimws(msgid)
    return cbi_sfh(k)


# --------------------------------------------------------------------------- #
# lmo 解析
# --------------------------------------------------------------------------- #
def read_lmo(blob):
    if len(blob) < 4:
        raise ValueError('lmo too short')
    idx_off = struct.unpack('>I', blob[-4:])[0]
    if idx_off > len(blob) - 4:
        raise ValueError('idx_offset %d out of range (size %d)' % (idx_off, len(blob)))
    if (len(blob) - idx_off - 4) % 16:
        raise ValueError('index area not a multiple of 16 bytes')
    n = (len(blob) - idx_off - 4) // 16
    table = {}
    order = []
    for i in range(n):
        key, valid, off, ln = struct.unpack('>IIII', blob[idx_off + i * 16: idx_off + (i + 1) * 16])
        if off + ln > idx_off:
            raise ValueError('entry %d value out of data area' % i)
        order.append(key)
        table['%08x' % key] = blob[off:off + ln].decode('utf-8')
    return table, order, idx_off, n


def parse_po(text):
    """返回 [(msgid, msgstr)]，支持多行续行；跳过表头与空 msgid。"""
    entries = []
    cur_id, cur_str, field = None, None, None

    def unquote(s):
        s = s.strip()
        if len(s) >= 2 and s[0] == '"' and s[-1] == '"':
            s = s[1:-1]
        return (s.replace('\\n', '\n').replace('\\t', '\t').replace('\\r', '\r')
                 .replace('\\"', '"').replace('\\\\', '\\'))

    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        if line.startswith('msgid_plural') or line.startswith('msgctxt'):
            field = None
            continue
        if line.startswith('msgid '):
            if cur_id is not None and cur_str is not None:
                entries.append((cur_id, cur_str))
            cur_id, cur_str, field = unquote(line[6:]), None, 'id'
        elif line.startswith('msgstr '):
            cur_str, field = unquote(line[7:]), 'str'
        elif line.startswith('"'):
            v = unquote(line)
            if field == 'id':
                cur_id = (cur_id or '') + v
            elif field == 'str':
                cur_str = (cur_str or '') + v
    if cur_id is not None and cur_str is not None:
        entries.append((cur_id, cur_str))
    return entries


def verify(lmo_blob, po_text, verbose=True):
    """返回 (ok, problems)。ok=True 表示每条 po 都能被前端查表命中。"""
    problems = []
    table, order, idx_off, n = read_lmo(lmo_blob)

    if order != sorted(order):
        problems.append('index is not sorted ascending by key_id (lmo_find_entry uses binary search)')

    entries = [(i, s) for i, s in parse_po(po_text) if i]
    hit = 0
    for msgid, msgstr in entries:
        if not msgstr:
            problems.append('empty msgstr: %r' % msgid)
            continue
        key = lookup_key(msgid)
        got = table.get(key)
        if got is None:
            problems.append('NOT FOUND in lmo: %r (key %s)' % (msgid, key))
        elif got != msgstr:
            problems.append('MISMATCH for %r: lmo=%r po=%r' % (msgid, got, msgstr))
        else:
            hit += 1

    if len(table) != len([e for e in entries if e[1]]):
        # po2lmo 会跳过「译文与原文 hash 相同」的条目，数量允许少于 po
        if len(table) > len(entries):
            problems.append('lmo has more entries (%d) than po (%d)' % (len(table), len(entries)))

    if verbose:
        print('[verify_lmo] 索引 %d 条 / po 有效 %d 条 / 命中 %d 条' % (n, len(entries), hit))
        if problems:
            print('[verify_lmo] 发现 %d 个问题：' % len(problems))
            for p in problems[:20]:
                print('   -', p)
            if len(problems) > 20:
                print('   ... 还有 %d 个' % (len(problems) - 20))
        else:
            print('[verify_lmo] OK  lmo 可被 LuCI 前端正确查表（cbi.js sfh 独立实现校验）')
    return (not problems), problems


def main():
    if len(sys.argv) != 3:
        print('usage: verify_lmo.py <file.lmo> <file.po>', file=sys.stderr)
        return 2
    blob = open(sys.argv[1], 'rb').read()
    po = open(sys.argv[2], encoding='utf-8').read()
    ok, _ = verify(blob, po)
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
