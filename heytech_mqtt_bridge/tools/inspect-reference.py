"""Extract evidence, never execute the Windows program or contact a controller."""
import argparse
import hashlib
import json
import re
import struct
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('exe', type=Path)
args = parser.parse_args()
data = args.exe.read_bytes()
literals = []
for match in re.finditer(rb'\xff\xff\xff\xff', data):
    offset = match.end()
    if offset + 4 >= len(data):
        continue
    length = struct.unpack_from('<I', data, offset)[0]
    start = offset + 4
    value = data[start:start + length]
    if not 1 <= length <= 240 or start + length >= len(data) or data[start + length] != 0:
        continue
    if any(byte < 32 and byte not in (9, 10, 13) for byte in value):
        continue
    text = value.decode('cp1252', errors='replace')
    if re.fullmatch(r'[rs][a-z]{2}', text) or text.startswith('[') or text.endswith('=') or 0x8c180 <= start <= 0x8c680:
        literals.append({'fileOffset': hex(start), 'value': text})
print(json.dumps({'file': args.exe.name, 'sha256': hashlib.sha256(data).hexdigest(),
                  'scope': 'Static literals only; no verified field layouts or write effects',
                  'literals': literals}, ensure_ascii=False, indent=2))
