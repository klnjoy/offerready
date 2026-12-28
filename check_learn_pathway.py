"""Verify the real rendered Learn hub, after `mkdocs build`.

No browser, external service, account or AI request is required.
"""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

SITE = Path(__file__).resolve().parent / "site"
HOME = SITE / "index.html"
HUB = SITE / "learn" / "index.html"
GROUPS = {"or-learn-routes": 3, "or-learn-delivery": 6}


class LearnPage(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.group = None
        self.div_depth = 0
        self.cards = {g: 0 for g in GROUPS}
        self.hrefs = []
        self.ids = set()
        self.cells = []
        self.first_cell = False
        self.cell = ""
        self.in_table = False
        self.in_row = False
        self.seen_cell = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if "id" in a:
            self.ids.add(a["id"])
        if tag == "div":
            if self.group:
                self.div_depth += 1
            else:
                self.group = next((g for g in GROUPS if g in a.get("class", "").split()), None)
                if self.group:
                    self.div_depth = 1
        if self.group and tag == "li":
            self.cards[self.group] += 1
        if self.group and tag == "a" and a.get("href"):
            self.hrefs.append(a["href"])
        if tag == "table":
            self.in_table = True
        if self.in_table and tag == "tr":
            self.in_row = True
            self.seen_cell = False
        if self.in_row and tag in ("td", "th") and not self.seen_cell:
            self.seen_cell = True
            self.first_cell = True
            self.cell = ""

    def handle_endtag(self, tag):
        if self.group and tag == "div":
            self.div_depth -= 1
            if self.div_depth == 0:
                self.group = None
        if self.first_cell and tag in ("td", "th"):
            self.first_cell = False
            if self.cell.strip().isdigit():
                self.cells.append(int(self.cell.strip()))
        if tag == "tr":
            self.in_row = False
        if tag == "table":
            self.in_table = False

    def handle_data(self, data):
        if self.first_cell:
            self.cell += data


def parse(path):
    page = LearnPage()
    page.feed(path.read_text(encoding="utf-8"))
    return page


page = parse(HUB)
assert page.cards == GROUPS, page.cards
assert page.cells == list(range(1, 22)), page.cells
assert {"genai-topics", "choose-your-learning-route", "learn-build-ship-grow",
        "enterprise-delivery-pathway", "practise-what-you-read"} <= page.ids
def check_routes(page, origin):
    checked = 0
    for href in page.hrefs:
        u = urlsplit(href)
        assert not u.scheme and not u.netloc, f"Expected a library or in-page route: {href}"
        target = (origin.parent / unquote(u.path)).resolve() if u.path else origin
        assert target.is_relative_to(SITE) and target.is_file(), f"Missing target: {href}"
        if u.fragment:
            assert unquote(u.fragment) in parse(target).ids, f"Missing anchor: {href}"
        checked += 1
    return checked


checked = check_routes(page, HUB)
assert checked >= 20, checked
home = parse(HOME)
assert home.cards == {"or-learn-routes": 3, "or-learn-delivery": 0}, home.cards
assert {"offerready", "choose-your-learning-route", "start-here-study-in-this-order",
        "not-sure-where-to-begin", "whats-in-the-library", "practice-with-your-own-job"} <= home.ids
home_checked = check_routes(home, HOME)
assert home_checked == 8, home_checked
assert any("learn/index.html#enterprise-delivery-pathway" in href for href in home.hrefs)
print(f"PASS: 3 homepage routes ({home_checked} links), 3 Learn routes, 6 enterprise stages, "
      f"all 21 existing steps, {checked} rendered Learn route links and anchors.")
