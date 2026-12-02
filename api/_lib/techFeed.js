/**
 * Tech news feed for /events "What's new": the latest headlines from official
 * company news feeds (RSS/Atom), fetched by the server so visitors' browsers
 * only talk to us. Headline, link, source and date only — no article text.
 * Cached in memory for 30 minutes; a feed that fails or is slow is skipped.
 * Nothing about visitors is read or stored.
 */

'use strict';

const SOURCES = [
  { id: 'aws', name: 'AWS', topic: 'Cloud', url: 'https://aws.amazon.com/about-aws/whats-new/recent/feed/' },
  { id: 'aws-blog', name: 'AWS News Blog', topic: 'Cloud', url: 'https://aws.amazon.com/blogs/aws/feed/' },
  { id: 'gcp', name: 'Google Cloud', topic: 'Cloud', url: 'https://cloudblog.withgoogle.com/rss/' },
  { id: 'azure', name: 'Microsoft Azure', topic: 'Cloud', url: 'https://azure.microsoft.com/en-us/blog/feed/' },
  { id: 'openai', name: 'OpenAI', topic: 'AI', url: 'https://openai.com/news/rss.xml' },
  { id: 'google-ai', name: 'Google AI', topic: 'AI', url: 'https://blog.google/technology/ai/rss/' },
  { id: 'nvidia', name: 'NVIDIA', topic: 'AI', url: 'https://blogs.nvidia.com/feed/' },
  { id: 'github', name: 'GitHub', topic: 'Developer tools', url: 'https://github.blog/changelog/feed/' },
  { id: 'k8s', name: 'Kubernetes', topic: 'Developer tools', url: 'https://kubernetes.io/feed.xml' },
];

const MAX_AGE_DAYS = 14;
const PER_SOURCE = 6;
const MAX_ITEMS = 40;
const TTL_MS = 30 * 60 * 1000;
const TIMEOUT_MS = 6000;

function decode(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
}

function tag(block, name) {
  const m = block.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i'));
  return m ? m[1] : '';
}

/** Items from one RSS or Atom document: [{ title, url, date }]. */
function parseFeed(xml) {
  const out = [];
  const blocks = String(xml || '').match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) || [];
  for (const b of blocks) {
    const title = decode(tag(b, 'title'));
    let url = decode(tag(b, 'link'));
    if (!/^https?:\/\//.test(url)) {
      const alt = b.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) || b.match(/<link[^>]*href=["']([^"']+)["']/i);
      url = alt ? decode(alt[1]) : '';
    }
    const when = Date.parse(decode(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date')));
    if (!title || !/^https:\/\//.test(url) || !Number.isFinite(when)) continue;
    out.push({ title: title.length > 160 ? title.slice(0, 159).trimEnd() + '…' : title, url, date: new Date(when).toISOString() });
  }
  return out;
}

/** Newest first, recent only, a few per source, no duplicate links. */
function pick(perSource, now) {
  const seen = new Set();
  const all = [];
  for (const { src, items } of perSource) {
    items
      .filter((i) => { const age = now - Date.parse(i.date); return age >= -3600000 && age <= MAX_AGE_DAYS * 86400000; })
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, PER_SOURCE)
      .forEach((i) => { if (!seen.has(i.url)) { seen.add(i.url); all.push(Object.assign({ source: src.name, source_id: src.id, topic: src.topic }, i)); } });
  }
  return all.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, MAX_ITEMS);
}

async function fetchOne(src, fetchImpl) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetchImpl(src.url, { signal: ctrl.signal, headers: { 'User-Agent': 'OfferReady tech feed (+https://getofferready.app)', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' } });
    if (!r.ok) return [];
    return parseFeed((await r.text()).slice(0, 2000000));
  } catch (_e) {
    return [];
  } finally { clearTimeout(t); }
}

let cache = null;

/** { updated, items, sources } — cached for 30 minutes. */
async function techFeed(opts) {
  const o = opts || {};
  const now = o.now || Date.now();
  if (!o.fresh && cache && now - cache.at < TTL_MS) return cache.body;
  const fetchImpl = o.fetch || fetch;
  const perSource = await Promise.all(SOURCES.map(async (src) => ({ src, items: await fetchOne(src, fetchImpl) })));
  const body = { updated: new Date(now).toISOString(), items: pick(perSource, now), sources: SOURCES.map((s) => s.name) };
  if (body.items.length) cache = { at: now, body };
  return body;
}

function resetCache() { cache = null; }

module.exports = { techFeed, parseFeed, pick, SOURCES, resetCache };
