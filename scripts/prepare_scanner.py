"""Split the offline viewer for upload. Jekyll serves the joined HTML at its original URL."""
from pathlib import Path

root = Path(__file__).resolve().parents[1]
viewer = Path("my_handheld_LS/handheld_PLS.html")
data = (root / viewer).read_bytes()
if b"{{" in data or b"{%" in data or not data.lstrip().lower().startswith(b"<!doctype html"):
    raise SystemExit("Expected a standalone HTML viewer without Liquid tags.")

# Split on character boundaries, even when the viewer contains Chinese text.
data.decode("utf-8")
parts = root / "_includes/handheld"
parts.mkdir(exist_ok=True)
previous = {p for p in parts.glob("*.part") if p.stem.isdecimal()}
tags = []
size = 3_600_000
offset = 0
while offset < len(data):
    end = min(offset + size, len(data))
    while end < len(data) and data[end] & 0xC0 == 0x80:
        end -= 1
    path = parts / f"{len(tags):02}.part"
    path.write_bytes(data[offset:end])
    offset = end
    previous.discard(path)
    tags.append("{% include handheld/" + path.name + " -%}")

header = f"---\nlayout: none\npermalink: /{viewer.as_posix()}\nsitemap: false\n---\n"
(root / "_pages/handheld.html").write_bytes((header + "\n".join(tags) + "\n").encode("utf-8"))
for path in previous:
    path.unlink()
print(f"Prepared {len(tags)} parts for {len(data) / 1024**2:.1f} MiB of HTML.")
