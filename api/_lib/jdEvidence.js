'use strict';

// A source excerpt must be present in the supplied posting, not model-invented.
// Whitespace/typographic quotes only; don't normalize away negation or punctuation.
const exactText = (s) => String(s || '').normalize('NFC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();

// Recognize explicit employer headings, including pasted inline lists. Plain
// responsibilities without explicit priority remain for the model to interpret.
// Don't infer that all text after the first preferred section is optional.
const HEAD = /(?:^|[\n;.!?]\s*|\s{2,})(?:[-•*]\s*)?(?:#{1,6}\s*|\*{1,2})?((?:minimum|required|basic|essential|mandatory|preferred|desired|optional)\s+(?:qualifications|requirements|skills|experience)|(?:what you(?:'|’)ll need|what you(?:'|’)ll do|what you bring|what we(?:'|’)re looking for|what you will do|you will|who you are|you might thrive in this role if you have|must[- ]haves?|nice[- ]to[- ]haves?|bonus points|bonus qualifications|qualifications|requirements|(?:key |main |primary |core |job )?responsibilities|(?:interview(?: process| format| exercise)?|hiring process|application process|selection process|candidate notice|legal notice)|preferred|required|benefits(?: and perks)?|about us|about the role|about [A-Za-z0-9 .&-]{1,50}|what we offer|compensation|salary|equal opportunity(?: employer)?|how to apply))\s*(?:\*{1,2})?\s*(?::|(?=\r?\n|$))/gim;

function jdSections(jd) {
  const text = String(jd || '');
  const chunks = [];
  let start = 0, importance = null, heading = null;
  for (const m of text.matchAll(HEAD)) {
    chunks.push({ text: text.slice(start, m.index), importance, heading });
    start = m.index + m[0].length;
    const label = m[1].toLowerCase();
    heading = label;
    importance = /^(?:what we offer|benefits|compensation|salary|about|interview|hiring process|application process|selection process|candidate notice|legal notice|equal opportunity|how to apply)/.test(label) ? null
      : /^(?:preferred|desired|optional|nice|bonus)/.test(label) ? 'preferred'
      : /^(?:minimum|required|basic|essential|mandatory|qualifications|requirements|must|what you|what we|you will|who you|you might thrive|(?:key |main |primary |core |job )?responsibilities)/.test(label) ? 'essential' : null;
  }
  chunks.push({ text: text.slice(start), importance, heading });
  return chunks;
}

function sourcePriority(source, jd) {
  const q = exactText(source);
  if (!q) return { found: false, importance: null };
  const literal = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const whole = new RegExp('(^|[^\\p{L}\\p{N}+#])' + literal + '(?=$|[^\\p{L}\\p{N}+#])','u');
  if (!whole.test(exactText(jd))) return { found: false, importance: null };
  const matched = jdSections(jd).filter((c) => whole.test(exactText(c.text)));
  const headed = /^(?:(?:minimum|required|basic|essential|mandatory)\s+(?:qualifications|requirements|skills|experience)|qualifications|requirements|required|must[- ]haves?)\s*:/i.test(q) ? 'essential'
    : /^(?:(?:preferred|desired|optional)\s+(?:qualifications|requirements|skills|experience)|preferred|nice[- ]to[- ]haves?|bonus points)\s*:/i.test(q) ? 'preferred' : null;
  const labels = [...new Set(matched.map(c => {
    // Explicit item-level exceptions take precedence over the heading.
    const item = exactText(source);
    const containing = c.text.split(/(?:[\r\n;]+|[.!?](?=\s|$))/).map(exactText).filter(line => line.includes(q));
    const context = containing.length === 1 ? containing[0] : item;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // An omitted item-level qualifier is still authoritative when adjacent
    // to the excerpt, e.g. "Docker is optional" vs a quote of "Docker".
    if (new RegExp(escaped + '\\s+(?:is\\s+)?(?:optional|preferred|not required|a plus)\\b').test(context)) return 'preferred';
    if (new RegExp(escaped + '\\s+(?:is\\s+)?(?:required|mandatory)\\b').test(context)) return 'essential';
    if (/\b(?:not required|optional|preferred|nice to have|a plus)\b/.test(item)) return 'preferred';
    if (/\b(?:must have|required|mandatory|minimum)\b/.test(item)) return 'essential';
    return c.importance;
  }))];
  return { found: true, importance: labels.length === 1 ? labels[0] : headed };
}

module.exports = { exactText, jdSections, sourcePriority };
