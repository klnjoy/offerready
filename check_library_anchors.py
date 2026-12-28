"""Check rendered local library page and fragment targets after mkdocs build.

Includes navigation/sidebar/footer and article links on every generated Markdown
page. External sites and product-app routes are not contacted by this check.
"""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit
import sys

ROOT = Path(__file__).resolve().parent
DOCS = ROOT / "docs"
SITE = (ROOT / "site").resolve()
ORIGIN = "https://getofferready.app"
PREFIX = "/library/"


class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ids = set()
        self.links = set()
        self.redirect = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if a.get("id"):
            self.ids.add(a["id"])
        if tag == "a":
            if a.get("name"):
                self.ids.add(a["name"])
            if a.get("href"):
                self.links.add(a["href"])
        if tag == "meta" and a.get("http-equiv", "").lower() == "refresh":
            self.redirect = True


pages = sorted(p.relative_to(DOCS).with_suffix(".html") for p in DOCS.rglob("*.md"))
cache = {}


def parse(path):
    if path not in cache:
        page = Page()
        page.feed(path.read_text(encoding="utf-8", errors="replace"))
        cache[path] = page
    return cache[path]


checked = set()
errors = []
for rel in pages:
    path = SITE / rel
    if not path.is_file():
        errors.append(f"Missing rendered page: {rel}")
        continue
    for href in parse(path).links:
        url = urlsplit(urljoin(f"{ORIGIN}{PREFIX}{rel.as_posix()}", href))
        if url.scheme not in ("http", "https") or url.netloc != "getofferready.app":
            continue
        if not url.path.startswith(PREFIX):
            continue
        target = (SITE / unquote(url.path[len(PREFIX):])).resolve()
        if not target.is_relative_to(SITE):
            errors.append(f"{rel}: path outside library: {href}")
            continue
        if target.is_dir() or (not target.exists() and not target.suffix):
            target /= "index.html"
        key = (rel, target, url.fragment)
        if key in checked:
            continue
        checked.add(key)
        if not target.is_file():
            errors.append(f"{rel}: missing target: {href}")
        elif url.fragment and target.suffix == ".html":
            page = parse(target)
            # Generated legacy redirect stubs have no article IDs; their
            # redirected documents are checked independently above.
            if not page.redirect and unquote(url.fragment) not in page.ids:
                errors.append(f"{rel}: missing anchor: {href}")

print(f"Checked {len(pages)} rendered pages and {len(checked)} distinct local page/fragment references.")
if errors:
    for error in errors[:100]:
        print(error)
    print(f"FAIL: {len(errors)} broken rendered internal references.")
    sys.exit(1)
print("PASS: all checked rendered library references resolve.")
