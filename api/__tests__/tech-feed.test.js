'use strict';
const test = require('node:test');
const assert = require('node:assert');
const tf = require('../_lib/techFeed');

const NOW = Date.parse('2026-12-02T00:00:00Z');
const RSS = `<?xml version="1.0"?><rss><channel><title>X</title>
<item><title><![CDATA[New thing &amp; more]]></title><link>https://aws.amazon.com/a</link><pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate><description>long text</description></item>
<item><title>Old</title><link>https://aws.amazon.com/old</link><pubDate>Mon, 01 Sep 2026 10:00:00 GMT</pubDate></item>
<item><title>No https</title><link>http://x.test/y</link><pubDate>Tue, 01 Dec 2026 09:00:00 GMT</pubDate></item>
</channel></rss>`;
const ATOM = `<feed><entry><title type="html">Atom &lt;b&gt;item&lt;/b&gt;</title><link rel="alternate" href="https://kubernetes.io/blog/z/"/><updated>2026-11-30T08:00:00Z</updated></entry></feed>`;

test('parseFeed reads RSS and Atom, keeps only https links with dates', () => {
  const r = tf.parseFeed(RSS);
  assert.strictEqual(r.length, 2);
  assert.strictEqual(r[0].title, 'New thing & more');
  const a = tf.parseFeed(ATOM);
  assert.deepStrictEqual(a.map((x) => [x.title, x.url]), [['Atom item', 'https://kubernetes.io/blog/z/']]);
});

test('techFeed: newest first, recent only, failing feeds skipped, no article text', async () => {
  tf.resetCache();
  const fake = async (url) => {
    if (url.includes('aws.amazon.com/about-aws')) return { ok: true, text: async () => RSS };
    if (url.includes('kubernetes')) return { ok: true, text: async () => ATOM };
    if (url.includes('openai')) throw new Error('down');
    return { ok: false, text: async () => '' };
  };
  const body = await tf.techFeed({ now: NOW, fetch: fake, fresh: true });
  assert.deepStrictEqual(body.items.map((i) => i.title), ['New thing & more', 'Atom item']);
  assert.strictEqual(body.items[0].source, 'AWS');
  assert.strictEqual(body.items[1].topic, 'Developer tools');
  assert.ok(!('description' in body.items[0]));
  assert.ok(body.sources.length >= 8);
});
