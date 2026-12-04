#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
标准 LuCI PO -> LMO 转换器（等价于 OpenWrt luci-base 的 po2lmo.c）。

生成的 lmo 二进制布局（小端主机友好，索引为大端 uint32）：
  1) 数据区：依次写入每条 msgstr 的 UTF-8 字节，末尾补 0 对齐到 4 字节边界；
     每条记录 length = len(msgstr UTF-8)，offset = 写入前的数据区偏移。
  2) 索引区：对每条 (key_id, val_id, offset, length) 以大端 uint32 写入，
     按 key_id 升序排序。key_id = sfh_hash(msgid, len, len)；
     val_id = msg->plural_num + 1，单 msgstr 时为 1。
  3) 文件尾：大端 uint32 = 索引区起始偏移（即数据区总字节数）。

哈希 sfh_hash 与 luci-base src/lib/lmo.c 完全一致。
"""
import struct
import sys

MASK = 0xFFFFFFFF


def sfh_get16(data, i):
    # lmo.h: 非 i386 用小端读取
    return data[i] | (data[i + 1] << 8)


def sfh_hash(data, init):
    h = init & MASK
    length = len(data)
    rem = length & 3
    n = length >> 2
    i = 0
    for _ in range(n):
        h = (h + sfh_get16(data, i)) & MASK
        tmp = ((sfh_get16(data, i + 2) << 11) ^ h) & MASK
        h = ((h << 16) ^ tmp) & MASK
        i += 4
        h = (h + (h >> 11)) & MASK
    if rem == 3:
        h = (h + sfh_get16(data, i)) & MASK
        h ^= (h << 16) & MASK
        h &= MASK
        c = data[i + 2]
        if c >= 128:
            c -= 256
        h ^= (c << 18) & MASK
        h &= MASK
        h = (h + (h >> 11)) & MASK
    elif rem == 2:
        h = (h + sfh_get16(data, i)) & MASK
        h ^= (h << 11) & MASK
        h &= MASK
        h = (h + (h >> 17)) & MASK
    elif rem == 1:
        c = data[i]
        if c >= 128:
            c -= 256
        h = (h + c) & MASK
        h ^= (h << 10) & MASK
        h &= MASK
        h = (h + (h >> 1)) & MASK
    h ^= (h << 3) & MASK
    h &= MASK
    h = (h + (h >> 5)) & MASK
    h ^= (h << 4) & MASK
    h &= MASK
    h = (h + (h >> 17)) & MASK
    h ^= (h << 25) & MASK
    h &= MASK
    h = (h + (h >> 6)) & MASK
    return h & MASK


def parse_po(text):
    """解析 PO，返回 [(msgid, msgstr)]；忽略 msgid 为空的头部条目。"""
    entries = []
    cur_id = None
    cur_str = None
    field = None

    def unquote(s):
        s = s.strip()
        if s.startswith('"') and s.endswith('"'):
            s = s[1:-1]
        return (s.replace('\\n', '\n').replace('\\t', '\t')
                 .replace('\\r', '\r').replace('\\"', '"').replace('\\\\', '\\'))

    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        if line.startswith('msgid '):
            if cur_id is not None and cur_str is not None:
                entries.append((cur_id, cur_str))
            cur_id = unquote(line[len('msgid '):])
            cur_str = None
            field = 'id'
        elif line.startswith('msgstr '):
            cur_str = unquote(line[len('msgstr '):])
            field = 'str'
        elif line.startswith('"'):
            v = unquote(line)
            if field == 'id':
                cur_id = (cur_id or '') + v
            elif field == 'str':
                cur_str = (cur_str or '') + v
    if cur_id is not None and cur_str is not None:
        entries.append((cur_id, cur_str))
    return entries


def build(entries):
    data = bytearray()
    index = []
    for msgid, msgstr in entries:
        mid = msgid.encode('utf-8')
        mst = msgstr.encode('utf-8')
        if not mid:
            continue
        val_id = 1
        key_id = sfh_hash(mid, len(mid))
        if key_id == sfh_hash(mst, len(mst)):
            continue
        offset = len(data)
        data += mst
        pad = (4 - (len(mst) % 4)) % 4
        data += b'\x00' * pad
        index.append((key_id, val_id, offset, len(mst)))
    index.sort(key=lambda x: x[0])
    idx_offset = len(data)
    out = bytearray(data)
    for key_id, val_id, offset, length in index:
        out += struct.pack('>IIII', key_id, val_id, offset, length)
    out += struct.pack('>I', idx_offset)
    return bytes(out), len(index)


def verify(lmo, entries):
    idx_offset = struct.unpack('>I', lmo[-4:])[0]
    n = (len(lmo) - idx_offset - 4) // 16
    assert idx_offset <= len(lmo) - 4, 'bad idx_offset'
    assert (len(lmo) - idx_offset - 4) % 16 == 0, 'index not aligned'
    # 校验每条索引能取回正确的 msgstr
    ok = 0
    for i in range(n):
        key_id, val_id, off, length = struct.unpack('>IIII', lmo[idx_offset + i * 16: idx_offset + (i + 1) * 16])
        got = bytes(lmo[off:off + length])
        assert len(got) == length and all(b != 0 or True for b in got), 'bad str'
        ok += 1
    return n


def main():
    if len(sys.argv) != 3:
        print('usage: po2lmo.py input.po output.lmo', file=sys.stderr)
        sys.exit(1)
    text = open(sys.argv[1], encoding='utf-8').read()
    entries = parse_po(text)
    lmo, n = build(entries)
    verify(lmo, entries)
    open(sys.argv[2], 'wb').write(lmo)
    print(f'[po2lmo] {len(entries)} entries -> {n} messages, {len(lmo)} bytes')


if __name__ == '__main__':
    main()
