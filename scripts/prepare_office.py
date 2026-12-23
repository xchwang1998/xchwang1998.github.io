"""Extract the office viewer's packed XYZ, RGB and point spacing arrays."""
import argparse
import base64
import gzip
import re
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("html", type=Path, help="Path to the original office walkthrough HTML")
args = parser.parse_args()
match = re.search(rb'<script\b[^>]*\bid="packed"[^>]*>(.*?)</script>', args.html.read_bytes(), re.S)
if not match:
    raise SystemExit("No embedded point cloud found.")
data = b"".join(match[1].split())
length = len(gzip.decompress(base64.b64decode(data, validate=True)))
if not length or length % 16:
    raise SystemExit("Expected 16 bytes per point.")

folder = Path(__file__).resolve().parents[1] / "_includes/office"
folder.mkdir(exist_ok=True)
previous = {p for p in folder.glob("*.part") if p.stem.isdecimal()}
tags = []
size = 3_600_000
for offset in range(0, len(data), size):
    part = folder / f"{len(tags):02}.part"
    part.write_bytes(data[offset:offset + size])
    previous.discard(part)
    tags.append("{% include office/" + part.name + " -%}")
(folder / "cloud.html").write_bytes(("\n".join(tags) + "\n").encode())
for part in previous:
    part.unlink()
print(f"Prepared {length // 16:,} points in {len(tags)} parts.")
