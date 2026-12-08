"""Merge numbered translations into i18n_en.py.

    python3 i18n/merge.py <keys.txt> <values.txt> [<values.txt> ...]

keys.txt is the numbered dump of out/i18n_missing.json ("NNN<TAB>french"),
each values file holds "NNN<TAB>english" lines. Existing entries of
i18n_en.py are kept; new ones are added.
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
try:
    from i18n_en import EN
except ImportError:
    EN = {}


def numbered(path):
    out = {}
    for line in Path(path).read_text().splitlines():
        if not line.strip():
            continue
        num, _, text = line.partition("\t")
        out[int(num)] = text
    return out


keys = numbered(sys.argv[1])
vals = {}
for p in sys.argv[2:]:
    vals.update(numbered(p))
missing = sorted(set(keys) - set(vals))
extra = sorted(set(vals) - set(keys))
if missing or extra:
    sys.exit(f"numbering mismatch: missing values {missing[:10]}, values without key {extra[:10]}")
for n in sorted(keys):
    EN[keys[n]] = vals[n]
lines = ['"""English texts of the guide, keyed by the French source string (see tr() in build.py)."""', "EN = {"]
lines += [f"    {k!r}: {v!r}," for k, v in EN.items()]
lines.append("}")
(ROOT / "i18n_en.py").write_text("\n".join(lines) + "\n")
print(len(EN), "entries")
