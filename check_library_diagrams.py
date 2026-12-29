"""Check that all authored Mermaid fences survive library generation and rendering.

No external Mermaid service is contacted by this structural CI check; browser
verification of label scale/scroll is a separate UI test.
"""
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
import re
from sync_docs import _MERMAID_VIEW

ROOT = Path(__file__).resolve().parent
DOCS = ROOT / "docs"
SITE = ROOT / "site"
FENCE = re.compile(r"^([ \t]*)(`{3,})mermaid[ \t]*\n", re.MULTILINE)


class MermaidBlocks(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.blocks = []
        self.current = None

    def handle_starttag(self, tag, attrs):
        if tag == "pre" and "mermaid" in dict(attrs).get("class", "").split():
            self.current = []

    def handle_data(self, text):
        if self.current is not None:
            self.current.append(text)

    def handle_endtag(self, tag):
        if tag == "pre" and self.current is not None:
            self.blocks.append("".join(self.current))
            self.current = None


kinds = Counter()
count = pages = 0
for source in sorted(DOCS.rglob("*.md")):
    markdown = source.read_text(encoding="utf-8")
    fences = list(FENCE.finditer(markdown))
    if not fences:
        continue
    relative = source.relative_to(DOCS).with_suffix(".html")
    page = MermaidBlocks()
    page.feed((SITE / relative).read_text(encoding="utf-8"))
    assert len(page.blocks) == len(fences), f"{relative}: expected {len(fences)} diagrams, rendered {len(page.blocks)}"
    for block in page.blocks:
        lines = block.splitlines()
        assert lines[0] == _MERMAID_VIEW and len(lines) > 2, f"{relative}: missing native-size directive or diagram definition"
        assert lines.count(_MERMAID_VIEW) == 1, f"{relative}: duplicate viewport directives"
        kinds[lines[1].strip().split()[0]] += 1
    count += len(page.blocks)
    pages += 1
assert count, "No Mermaid diagrams were found"
print(f"PASS: {count} native-size Mermaid diagrams on {pages} pages; types: {dict(kinds)}")
