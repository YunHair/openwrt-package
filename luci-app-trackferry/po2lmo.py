#!/usr/bin/env python3
"""Compile a LuCI PO file into LMO (Lua Machine Objects) format.

Compatible with OpenWrt luci-base/src/po2lmo.c:
  [4-byte aligned UTF-8 strings][16-byte big-endian index entries][uint32 strings_size]
"""
import re
import struct
import sys

MASK = 0xFFFFFFFF


def sfh_get16(data: bytes, off: int) -> int:
    return data[off] | (data[off + 1] << 8)


def sfh_hash(data: bytes, init: int) -> int:
    length = len(data)
    if length <= 0:
        return 0
    h = init & MASK
    rem = length & 3
    chunks = length >> 2
    off = 0
    for _ in range(chunks):
        h = (h + sfh_get16(data, off)) & MASK
        tmp = ((sfh_get16(data, off + 2) << 11) ^ h) & MASK
        h = ((h << 16) ^ tmp) & MASK
        off += 4
        h = (h + (h >> 11)) & MASK
    if rem == 3:
        h = (h + sfh_get16(data, off)) & MASK
        h ^= h << 16
        h &= MASK
        b = data[off + 2]
        if b >= 128:
            b -= 256
        h ^= (b << 18) & MASK
        h = (h + (h >> 11)) & MASK
    elif rem == 2:
        h = (h + sfh_get16(data, off)) & MASK
        h ^= h << 11
        h &= MASK
        h = (h + (h >> 17)) & MASK
    elif rem == 1:
        b = data[off]
        if b >= 128:
            b -= 256
        h = (h + b) & MASK
        h ^= h << 10
        h &= MASK
        h = (h + (h >> 1)) & MASK
    h ^= h << 3
    h &= MASK
    h = (h + (h >> 5)) & MASK
    h ^= h << 4
    h &= MASK
    h = (h + (h >> 17)) & MASK
    h ^= h << 25
    h &= MASK
    h = (h + (h >> 6)) & MASK
    return h


def extract_string(line: str) -> str:
    """Mirror po2lmo.c extract_string(): only \\" and \\\\ are unescaped."""
    start = line.find('"')
    if start < 0:
        return ''
    out = []
    esc = False
    for ch in line[start + 1:]:
        if esc:
            if ch in ('"', '\\'):
                out.append(ch)
            else:
                out.append('\\')
                out.append(ch)
            esc = False
        elif ch == '\\':
            esc = True
        elif ch == '"':
            break
        else:
            out.append(ch)
    return ''.join(out)


def parse_po(path: str):
    msgctxt = None
    msgid = None
    msgid_plural = None
    msgstr = {}
    cur = [None]
    plural_num = 0

    def flush():
        nonlocal msgctxt, msgid, msgid_plural, msgstr, cur
        if msgid is not None or msgstr.get(0):
            yield (msgctxt, msgid, msgid_plural, dict(msgstr))
        msgctxt = None
        msgid = None
        msgid_plural = None
        msgstr = {}
        cur = [None]

    with open(path, 'r', encoding='utf-8-sig') as fp:
        for line in fp:
            line = line.rstrip('\r\n')
            if line.startswith('msgctxt "'):
                yield from flush()
                msgctxt = extract_string(line)
                cur = [('ctxt',)]
            elif line.startswith('msgid "'):
                yield from flush()
                msgid = extract_string(line)
                cur = [('id',)]
            elif line.startswith('msgid_plural "'):
                msgid_plural = extract_string(line)
                cur = [('id_plural',)]
            elif line.startswith('msgstr "'):
                plural_num = 0
                msgstr[0] = extract_string(line)
                cur = [('str', 0)]
            elif line.startswith('msgstr['):
                m = re.match(r'^msgstr\[(\d+)\]\s+"', line)
                if m:
                    plural_num = int(m.group(1))
                    msgstr[plural_num] = extract_string(line)
                    cur = [('str', plural_num)]
            elif line.startswith('"') and cur[0] is not None:
                kind = cur[0][0]
                if kind == 'ctxt':
                    msgctxt += extract_string(line)
                elif kind == 'id':
                    msgid += extract_string(line)
                elif kind == 'id_plural':
                    msgid_plural += extract_string(line)
                elif kind == 'str':
                    msgstr[plural_num] += extract_string(line)
        yield from flush()


def compile_po(po_path: str, lmo_path: str):
    strings = bytearray()
    entries = []

    def append_string(text: str) -> int:
        raw = text.encode('utf-8')
        off = len(strings)
        strings.extend(raw)
        strings.extend(b'\0' * ((4 - (len(raw) % 4)) % 4))
        return off, len(raw)

    for ctxt, msgid, msgid_plural, msgstr in parse_po(po_path):
        if msgid and msgstr.get(0):
            for idx, val in msgstr.items():
                if not val:
                    continue
                if ctxt and msgid_plural:
                    key = f'{ctxt}\1{msgid}\2{idx}'
                elif ctxt:
                    key = f'{ctxt}\1{msgid}'
                elif msgid_plural:
                    key = f'{msgid}\2{idx}'
                else:
                    key = msgid
                kb = key.encode('utf-8')
                vb = val.encode('utf-8')
                key_id = sfh_hash(kb, len(kb))
                val_id = sfh_hash(vb, len(vb))
                if key_id == val_id:
                    continue
                off, length = append_string(val)
                entries.append((key_id, (msgid_plural is not None and idx) or 1, off, length))
        elif msgstr.get(0):
            # Header entry: extract Plural-Forms value
            for field in msgstr[0].split('\\n'):
                if field.startswith('Plural-Forms: '):
                    val = field[len('Plural-Forms: '):]
                    off, length = append_string(val)
                    entries.append((0, 0, off, length))
                    break

    entries.sort(key=lambda e: e[0])
    with open(lmo_path, 'wb') as fp:
        fp.write(strings)
        for e in entries:
            fp.write(struct.pack('>IIII', *e))
        fp.write(struct.pack('>I', len(strings)))
    return len(entries)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        print(f'Usage: {sys.argv[0]} input.po output.lmo', file=sys.stderr)
        sys.exit(1)
    n = compile_po(sys.argv[1], sys.argv[2])
    print(f'Compiled {n} entries -> {sys.argv[2]}')
