"""Extract the embedded scanner from the offline export without importing its UI."""
import argparse
import base64
import gzip
import re
from pathlib import Path

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--camera", type=Path, metavar="HTML",
                    help="Prepare the LiDAR-Camera scanner from its offline viewer.")
args = parser.parse_args()
viewer = args.camera or Path("my_handheld_LS/handheld_PLS.html")
folder = "handheld-camera" if args.camera else "handheld"
source = (root / viewer).read_bytes()
match = re.search(rb'<script\b[^>]*\bid="packed"[^>]*>(.*?)</script>', source, re.S)
if not match:
    raise SystemExit('Expected a scanner export with an embedded "packed" model.')
data = b"".join(match[1].split())
if not gzip.decompress(base64.b64decode(data, validate=True)).startswith(b"glTF"):
    raise SystemExit("Expected a gzip-compressed GLB model.")
parts = root / "_includes" / folder
parts.mkdir(exist_ok=True)
previous = {p for p in parts.glob("*.part") if p.stem.isdecimal()}
tags = []
size = 3_600_000
for offset in range(0, len(data), size):
    path = parts / f"{len(tags):02}.part"
    path.write_bytes(data[offset:offset + size])
    previous.discard(path)
    tags.append("{% include " + folder + "/" + path.name + " -%}")

(parts / "model.html").write_bytes(("\n".join(tags) + "\n").encode("utf-8"))
for path in previous:
    path.unlink()
print(f"Prepared {len(tags)} parts for the embedded scanner model.")
