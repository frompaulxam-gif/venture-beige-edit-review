"""Embed the startup files in one response. Run after editing the catalog, config or media loader."""
from pathlib import Path

root = Path(__file__).resolve().parents[1]
page = root / "index.html"
begin = "<!-- embedded review startup: begin -->"
end = "<!-- embedded review startup: end -->"
before, rest = page.read_text().split(begin)
_, after = rest.split(end)
catalog = (root / "feed.json").read_text().replace("</", "<\\/")
config = (root / "config.js").read_text()
loader = (root / "review-media.js").read_text()
startup = f'\n<script id="review-catalog" type="application/json">{catalog}</script>\n<script>\n{config}\n{loader}\n</script>\n'
page.write_text(before + begin + startup + end + after)
