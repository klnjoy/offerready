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
        self.targets = {}
        self.all_hrefs = set()
        self.role_cards = 0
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
        if tag == "div" and "or-interview-role-card" in a.get("class", "").split():
            self.role_cards += 1
        if tag == "a" and a.get("href"):
            self.all_hrefs.add(a["href"])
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
            self.targets[a["href"]] = a.get("target")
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

# Cross-page fragment links use native anchor navigation (Material skips its
# instant router when an anchor has an explicit target). Production Vercel
# rewrite otherwise occasionally loses the fragment on the first click.
for fragment in ("learn-build-ship-grow", "ai-fde-forward-deployed-engineer",
                 "enterprise-delivery-pathway"):
    links = [href for href in home.hrefs if href.endswith("#" + fragment)]
    assert len(links) == 1 and home.targets[links[0]] == "_self", (fragment, links)
overview = parse(SITE / "interview" / "interview-guide-overview.html")
assert overview.role_cards == 7, overview.role_cards
assert {"role-tracks", "ai-engineer", "data-engineer", "forward-deployed-engineer",
        "ai-platform", "architect-staff", "engineering-manager", "program-agile-product",
        "plans-and-scenarios", "recommended-study-order", "all-question-banks",
        "role-general", "data-platform", "genai-stack", "ai-platform-leadership",
        "non-technical", "how-each-page-is-structured"} <= overview.ids
assert {"https://getofferready.app/practice", "https://getofferready.app/practice/bank",
        "https://getofferready.app/defend"} <= overview.all_hrefs
print("PASS: native homepage section links, seven Interview Guide role cards and preserved section anchors.")

# The four tab entry pages share one orientation panel, with the first real
# study action available without having to scroll through an overview.
class PortalPage(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.depth = 0
        self.hero_count = 0
        self.primary = []
        self.actions = []
        self.card_counts = {}
        self.card_group = None
        self.card_depth = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        classes = a.get("class", "").split()
        if tag == "div":
            if self.depth:
                self.depth += 1
            elif "or-portal-hero" in classes:
                self.hero_count += 1
                self.depth = 1
            if self.card_group:
                self.card_depth += 1
            else:
                self.card_group = next((c for c in classes if c in (
                    "or-portal-timelines", "or-portal-role-links", "or-portal-build",
                )), None)
                if self.card_group:
                    self.card_depth = 1
                    self.card_counts[self.card_group] = 0
        if self.depth and tag == "a" and "md-button" in classes:
            self.actions.append(a["href"])
            if "md-button--primary" in classes:
                self.primary.append(a["href"])
        if self.card_group and tag == "li":
            self.card_counts[self.card_group] += 1

    def handle_endtag(self, tag):
        if tag == "div":
            if self.depth:
                self.depth -= 1
            if self.card_group:
                self.card_depth -= 1
                if self.card_depth == 0:
                    self.card_group = None

PORTAL_CASES = {
    "start/index.html": ("#1-how-much-time-do-you-have", 3, {"or-portal-timelines": 4, "or-portal-role-links": 7}),
    "learn/index.html": ("llm-fundamentals/index.html", 3, {}),
    "Setup-Guides/index.html": ("local-environment/index.html", 3, {"or-portal-build": 5}),
    "interview/interview-guide-overview.html": ("#role-tracks", 4, {}),
}
for path, (primary, action_count, counts) in PORTAL_CASES.items():
    portal = PortalPage()
    portal.feed((SITE / path).read_text(encoding="utf-8"))
    assert portal.hero_count == 1, (path, portal.hero_count)
    assert portal.primary == [primary], (path, portal.primary)
    assert len(portal.actions) == action_count, (path, portal.actions)
    assert portal.card_counts == counts, (path, portal.card_counts)
    if path.startswith("interview/"):
        assert "interview-cheat-sheets.html" in portal.actions
        assert "#all-question-banks" in portal.actions
print("PASS: four consistent landing panels, first-study actions, timeline choices, role jumps, build steps and direct cheat-sheet access.")

# Interview revision: generated panels must cover every existing mapped bank,
# plus the separate worked-example FDE page. No article prompts are removed.
from build_practice_questions import TOPICS, extract
from sync_docs import clean_url_path


class RevisionPage(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.panels = []
        self.cheat_cards = 0
        self.question_details = 0
        self.first_question = 0
        self.h1 = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        classes = a.get("class", "").split()
        if tag == "h1":
            self.h1 += 1
        if "or-bank-guide" in classes:
            self.panels.append((a.get("data-bank-kind"), int(a["data-question-count"])))
        if "or-revision-card" in classes:
            self.cheat_cards += 1
        if tag == "details" and "question" in classes:
            self.question_details += 1
        if a.get("id") == "first-interview-question":
            self.first_question += 1


def revision_parse(rel):
    p = RevisionPage()
    p.feed((SITE / rel).read_text(encoding="utf-8"))
    return p


total = 0
for stem in TOPICS:
    rel = clean_url_path(f"Personal-SourceCode/{stem}.md").replace(".md", ".html")
    page = revision_parse(rel)
    expected = len(extract(SITE.parent / "personal-docs" / f"{stem}.md"))
    assert page.panels == [("recall", expected)], (rel, page.panels, expected)
    assert page.question_details == expected and page.first_question == 1, rel
    total += expected
legacy = revision_parse("interview/forward-deployed-engineer-interview-qa.html")
assert legacy.panels == [("worked", 26)] and legacy.first_question == 1
assert total == 708, total
cheat = revision_parse("interview/interview-cheat-sheets.html")
assert cheat.cheat_cards == 15 and cheat.h1 == 1, (cheat.cheat_cards, cheat.h1)
print(f"PASS: 15 cheat-sheet topics, {len(TOPICS)} interactive bank pages ({total} prompts), and 26 separate worked FDE examples.")

# Keep the interactive question artifact aligned with authored Q&A, and catch
# accidental repeated question titles without deleting intentional variants.
import json
import re
import unicodedata

payload = json.loads((SITE.parent / "docs" / "assets" / "interview_questions.json").read_text(encoding="utf-8"))
prompts = [q["q"] for q in payload["questions"]]
normalized = [" ".join(re.findall(r"\w+", unicodedata.normalize("NFKC", q).casefold())) for q in prompts]
assert len(prompts) == payload["count"] == total
assert len(set(normalized)) == total, "Duplicate normalized question titles in the practice bank"
assert [(q["source"], q["q"], q["a"]) for q in payload["questions"]] == [
    (stem, q["q"], q["a"])
    for stem in TOPICS
    for q in extract(SITE.parent / "personal-docs" / f"{stem}.md")
]
print(f"PASS: {total} unique prompts, generated answers match source.")
