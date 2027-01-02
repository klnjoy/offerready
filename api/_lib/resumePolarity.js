'use strict';
// Conservative explicit-denial and aspiration exclusion for a keyword preview.
// Not a semantic proficiency test. Work elsewhere in the résumé can still count.
function affirmativeResumeText(text) {
  const denial = /\b(?:no\s+(?:(?:hands[- ]on|prior|professional|production|direct|practical|real[- ]world)\s+)*(?:experience|knowledge|exposure|familiarity|skills?)\b|(?:never|haven['’]t|hasn['’]t|hadn['’]t|didn['’]t|don['’]t|doesn['’]t|have not|has not|had not|did not|do not|does not)\s+(?:\w+\s+){0,2}?(?:used?|worked|built|implemented|deployed|learned|know|have|claimed|experienced)\b|not\s+(?!only\b|just\b)|without\s+(?:(?:prior|hands[- ]on|production)\s+)*(?:experience|knowledge|exposure|familiarity)\b|(?:rather than|instead of|except for)\s+|(?:lack(?:s|ing)?|unfamiliar with)\s+|no\s+(?!(?:service\s+)?(?:downtime|data loss|outages?|incidents?|defects?|errors?|regressions?|failures?|duplicates?|issues?|manual intervention)\b)(?=\S))/i;
  const positive = /^(?:[-•*]\s*)?(?:built|used|designed|implemented|developed|deployed|managed|wrote|led|worked|created|operated|maintained|delivered|configured|tested|experience with|experienced in)\b/i;
  const header = /^(?:[-•*]\s*)?(?:skills|experience|projects|education|tools|employment|work history|certifications)\s*:/i;
  const exclusionHeader = /^(?:[-•*]\s*)?(?:no (?:prior |hands[- ]on )?experience|not familiar|skills? (?:not held|to learn)|learning goals|planned learning|future goals|aspirations)\s*:/i;
  const postfix = /\s*(?:[:(–—-]\s*|\s+(?:is|are|was|were)\s+|\s+)(?:no (?:prior |hands[- ]on )?experience|never used|not(?:\s+yet)?\s+(?:used|learned|familiar|experienced|something (?:i|we) (?:have|had) used)|not(?:\s+yet)?\s+worked with)\b/i;
  const aspiration = /^(?:[-•*]\s*)?(?:currently learning|planning to learn|want to learn|learning goals?|aspiring to learn|interested in learning|plan to study|skills to learn)\b/i;
  // Keep genuine "not only ... but also" together; other contrast clauses
  // can carry distinct affirmative or denied claims.
  const clauses = String(text || '').split(/([.!?](?=\s|$)|[;\r\n]+|\b(?:but(?!\s+also\b)|however|whereas)\b)/i);
  let excludedList = false, continuation = false;
  const accepted = [];
  for (let i=0; i<clauses.length; i+=2) {
    const clause=clauses[i].trim(), delimiter=clauses[i+1]||'';
    if (!clause) continue;
    if (exclusionHeader.test(clause) || aspiration.test(clause)) { excludedList=exclusionHeader.test(clause); continuation=/[,\/]\s*$|\b(?:and|or)\s*$/i.test(clause); continue; }
    if (header.test(clause)||positive.test(clause)) { excludedList=false; continuation=false; }
    if (excludedList || continuation) {
      continuation=/^[\r\n]/.test(delimiter) && /(?:[,/]|\b(?:and|or))\s*$/i.test(clause);
      continue;
    }
    const post = postfix.exec(clause);
    if (post) {
      // The denied skill precedes its marker: preserve a preceding positive
      // list item, never the denied subject itself.
      const prior=clause.slice(0,post.index);
      const boundary=prior.lastIndexOf(',');
      if(boundary>=0&&positive.test(prior.slice(0,boundary)))accepted.push(prior.slice(0,boundary).trim());
      continue;
    }
    const m=denial.exec(clause);
    const prefix=m?clause.slice(0,m.index).trim():clause;
    if(prefix)accepted.push(prefix+(!m&&/^[.!?]$/.test(delimiter)?delimiter:''));
    continuation=!!m&&/^[\r\n]/.test(delimiter)&&/(?:[,/]|\b(?:and|or))\s*$/i.test(clause);
  }
  return accepted.join('\n');
}

module.exports = { affirmativeResumeText };
