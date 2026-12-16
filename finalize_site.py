"""
Copy the heavy module files (PDFs, rendered notebooks, diagrams) into the built
site/ INCREMENTALLY — only files that are new or changed size.

mkdocs is configured to EXCLUDE Course-Modules/files/ from its build (see
exclude_docs in mkdocs.yml), so `mkdocs build` stays fast (markdown only). This
script tops up the built site with the large assets without re-copying the
~470 MB every time.

Run order:
    python sync_docs.py
    python -m mkdocs build --clean
    python finalize_site.py
"""

from __future__ import annotations

import html
import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "docs" / "Course-Modules" / "files"
DST = ROOT / "site" / "Course-Modules" / "files"
SITE = ROOT / "site"

# Social/SEO meta injected into every built page's <head>. No new dependency,
# no theme override — just a post-build string insert. Material already emits
# <meta name="description"> and a canonical link from site_description/site_url.
_OG_TITLE = "OfferReady — Production AI Engineering &amp; FDE Interview Prep"
_OG_DESC = ("Learn the technology, build the system, defend your decisions, and "
            "land the offer. Advanced question banks, model answers, and "
            "interactive practice for AI/GenAI, data, and FDE interviews.")
_OG_URL = "https://getofferready.app/library/"
_OG_IMG = _OG_URL + "assets/logo.svg"

_META_MARK = "<!--offerready-social-meta-->"


def _page_title_desc(text: str) -> tuple[str, str]:
    """Per-page OG title/description from the built HTML itself: the <title>
    Material emitted and the meta description (frontmatter description where
    the page sets one, else the site description). Falls back to the global
    OfferReady title/description when either is missing."""
    title = _OG_TITLE
    m = re.search(r"<title>(.*?)</title>", text, flags=re.DOTALL)
    if m and _clean(m.group(1)):
        title = html.escape(_clean(m.group(1)), quote=True)
    desc = _OG_DESC
    m = re.search(
        r'<meta\s+name="description"\s+content="([^"]*)"', text)
    if m and _clean(m.group(1)):
        desc = html.escape(_clean(m.group(1)), quote=True)
    return title, desc


def _meta_for(page_url: str, title: str = _OG_TITLE,
              desc: str = _OG_DESC) -> str:
    return (
        f'{_META_MARK}'
        f'<meta property="og:type" content="website">'
        f'<meta property="og:site_name" content="OfferReady">'
        f'<meta property="og:title" content="{title}">'
        f'<meta property="og:description" content="{desc}">'
        f'<meta property="og:url" content="{page_url}">'
        f'<meta property="og:image" content="{_OG_IMG}">'
        f'<meta name="twitter:card" content="summary">'
        f'<meta name="twitter:title" content="{title}">'
        f'<meta name="twitter:description" content="{desc}">'
        f'<meta name="twitter:image" content="{_OG_IMG}">'
    )


def inject_social_meta() -> int:
    """Insert Open Graph / Twitter card meta into every built HTML <head>.
    Idempotent via a marker comment. Returns count of files updated."""
    if not SITE.exists():
        return 0
    updated = 0
    for html in SITE.rglob("*.html"):
        # Skip the heavy copied module assets (rendered notebooks etc.).
        if "Course-Modules" in html.parts and "files" in html.parts:
            continue
        try:
            text = html.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        if _META_MARK in text or "</head>" not in text:
            continue
        rel = html.relative_to(SITE).as_posix()
        page_url = _OG_URL if rel == "index.html" else _OG_URL + rel
        title, desc = _page_title_desc(text)
        new = text.replace(
            "</head>", _meta_for(page_url, title, desc) + "</head>", 1)
        if new != text:
            try:
                html.write_text(new, encoding="utf-8")
                updated += 1
            except OSError:
                pass
    return updated


# A small titles-only index (pages and their sections) for the app's search.
# The full mkdocs search index is ~2 MB, too heavy to fetch on a phone.
_SKIP_TITLES = re.compile(r"^(index\.html|404\.html|(Privacy|Terms|Disclaimer|Changelog|Contact|Security|Compare)/)")


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", text or ""))).strip()


def write_search_titles() -> int:
    src = SITE / "search" / "search_index.json"
    if not src.exists():
        print(f"No search index (missing {src}); search titles not written.")
        return 0
    docs = json.loads(src.read_text(encoding="utf-8")).get("docs", [])
    page_title: dict[str, str] = {}
    for d in docs:
        loc = d.get("location", "")
        if "#" not in loc:
            page_title[loc] = _clean(d.get("title", ""))
    items, seen = [], set()
    for d in docs:
        loc = d.get("location", "")
        if not loc or _SKIP_TITLES.match(loc):
            continue
        title = _clean(d.get("title", ""))
        page, _, anchor = loc.partition("#")
        parent = page_title.get(page, "")
        if not title or (anchor and title == parent):
            continue
        key = (title.lower(), page)
        if key in seen:
            continue
        seen.add(key)
        items.append([title, loc, parent] if anchor else [title, loc])
    out = SITE / "assets" / "search_titles.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"v": 1, "items": items}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return len(items)


# Phase 2 URL cleanup redirect stubs: sync_docs.py writes the old->new map
# to docs/redirects.json (copied into site/ by mkdocs). Each old URL gets a
# meta-refresh stub (GitHub Pages has no server redirects) with a canonical
# link to the clean URL and a JS replace that preserves query + hash, so app
# deep links, bookmarks and search results keep working. Keep >= 6 months.
_STUB = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Moved — OfferReady study library</title>
<link rel="canonical" href="https://getofferready.app/library/{new}">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=/library/{new}">
<script>location.replace("/library/{new}" + location.search + location.hash);</script>
</head>
<body>
<p>This page moved to <a href="/library/{new}">getofferready.app/library/{new}</a>.</p>
</body>
</html>
"""


def write_redirect_stubs() -> int:
    manifest = SITE / "redirects.json"
    if not manifest.exists():
        print("No redirects.json; redirect stubs not written.")
        return 0
    redirects = json.loads(manifest.read_text(encoding="utf-8")).get("redirects", {})
    written = 0
    for old, new in sorted(redirects.items()):
        if not (SITE / new).exists():
            print(f"WARNING: redirect target missing, stub skipped: {old} -> {new}")
            continue
        dest = SITE / old
        if dest.exists():
            print(f"WARNING: old URL still a real page, stub skipped: {old}")
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(_STUB.format(new=new), encoding="utf-8")
        written += 1
    return written


# Moved-to-app redirect stubs + pricing + Phase 2 old URLs: reachable by URL
# so old links keep working, but they are not content and must not be
# offered in the sitemap.
_SITEMAP_EXCLUDE = (
    "Account/", "Analyze/", "Dashboard/", "Gap-Analysis/", "My-Jobs/",
    "Practice/", "Practice-Scenarios/", "Question-Bank/",
    "Sample-Walkthrough/", "Start-Here/", "Personal-SourceCode/",
    "GenAI-Topics/", "Technologies/", "Where-To-Start/", "pricing.html",
)


def prune_sitemap() -> int:
    """Remove moved-stub and pricing URLs from sitemap.xml. Returns count."""
    import gzip
    removed = 0
    for name, opener in (("sitemap.xml", open), ("sitemap.xml.gz", gzip.open)):
        path = SITE / name
        if not path.exists():
            continue
        with opener(path, "rt", encoding="utf-8", errors="replace") as fh:
            text = fh.read()
        def _drop(m: "re.Match[str]") -> str:
            nonlocal removed
            if any(frag in m.group(0) for frag in _SITEMAP_EXCLUDE):
                removed += 1
                return ""
            return m.group(0)
        new = re.sub(r"<url>.*?</url>", _drop, text, flags=re.DOTALL)
        if new != text:
            with opener(path, "wt", encoding="utf-8") as fh:
                fh.write(new)
    return removed


def main() -> None:
    meta_updated = inject_social_meta()
    print(f"Social meta injected into {meta_updated} pages.")
    print(f"Search titles written: {write_search_titles()} entries.")
    print(f"Sitemap stub URLs removed: {prune_sitemap()}.")
    print(f"Redirect stubs written: {write_redirect_stubs()}.")
    if not SRC.exists():
        print(f"No module files to copy (missing {SRC}).")
        return
    DST.mkdir(parents=True, exist_ok=True)
    copied = skipped = 0
    for src in SRC.rglob("*"):
        if src.is_dir():
            continue
        rel = src.relative_to(SRC)
        dst = DST / rel
        try:
            if dst.exists() and dst.stat().st_size == src.stat().st_size:
                skipped += 1
                continue
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
            copied += 1
        except OSError as exc:
            print(f"WARNING: could not copy {rel}: {exc}")
    print(f"Site files synced: {copied} copied, {skipped} unchanged (skipped).")


if __name__ == "__main__":
    main()
