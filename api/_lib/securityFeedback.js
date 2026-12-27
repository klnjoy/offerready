/**
 * Security-focused interview feedback, not a security scanner.
 *
 * Limit deterministic corrections to direct, affirmative candidate proposals or
 * explicit rejection of an access check in a question whose focus is security.
 * Ambiguous, conditional, quoted or corrected claims are left to the model.
 * Every correction retains an exact excerpt; no finding comes from model text.
 */
'use strict';

function explicitSecurityQuestion(prompt) {
  const q = String(prompt || '');
  return /\b(?:prevent|mitigate|defend against|protect(?: against)?|stop|avoid|detect|address|enforce|guard against)\b[^.!?\n]{0,110}\b(?:prompt injection|jailbreaks?|cross[- ]tenant (?:cache )?(?:leakage|leaks?)|unauthorized (?:document |data )?access|document[- ]level (?:access|permissions?)|tenant isolation)\b/i.test(q);
}

// Remove quotations before looking for a first-person proposal. Do not mistake
// an example attack or a rejected design for the candidate's adopted choice.
// Apostrophes inside words (don't, wouldn't) are not quotation marks.
function maskQuotes(answer) {
  return answer.replace(/"[^"]*"|“[^”]*”|‘[^’]*’|(^|[\s:(])'[^'\n]*'|\x60[^\x60]*\x60/g,
    (m) => ' '.repeat(m.length));
}

function sentences(answer) {
  const original = String(answer || '');
  const masked = maskQuotes(original);
  const rows = [];
  for (const m of masked.matchAll(/[^.!?\n]+[.!?]?/g)) {
    const text = m[0].trim();
    if (!text) continue;
    // Keep exact original wording, not the normalized regex input.
    const exact = original.slice(m.index, m.index + m[0].length).trim();
    rows.push({ text, exact, quoted: text !== exact });
  }
  return rows;
}

const FIRST_PERSON = /^(?:Fictional QA answer:\s*)?(?:I|we)\s+(?:would|will|do)\b/i;
const AMBIGUOUS = /\b(?:if|unless|otherwise|but|however|although|instead|rather|except|because|provided that)\b|\b(?:at|in|within)\s+the\s+(?:model|prompt|LLM)\s+layer\b/i;
const CORRECTION = /^(?:actually|correction\b|instead\b|rather\b|but\b|however\b|(?:that|this|the (?:above|previous) (?:approach|proposal))\s+(?:(?:would be|is|was)\s+(?:unsafe|wrong|insecure|a bad (?:idea|approach|design))|(?:should|must) not\b))|\b(?:not (?:a|my|our) recommendation|example of (?:a|an) (?:unsafe|bad|wrong) (?:answer|approach))\b/i;
const PERMISSION = /\b(?:document[- ]level|per[- ]document|user[- ]specific)\s+(?:(?:access\s+)?permissions?|access controls?|authorization|ACLs?)\b/i;
const SKIP_PERMISSION = /^(?:Fictional QA answer:\s*)?(?:I|we)\s+(?:(?:would|will|do)\s+not\s+(?:check|enforce|verify|validate|apply|respect)|(?:would|will)\s+(?:skip|bypass|omit|disable))\s+(?:the\s+)?(?:document[- ]level|per[- ]document|user[- ]specific)\b/i;
const CACHE_OR_RETRIEVAL = /\b(?:returning|serving|reading|reusing)\s+(?:the\s+)?cached (?:results?|responses?|answers?)\b|\bbefore retrieval\b/i;
const UNCHECKED_TOOL = /^(?:Fictional QA answer:\s*)?(?:I|we)\s+(?:would|will)\s+allow\s+the\s+(?:model|agent|LLM)\s+to\s+(?:invoke|call|execute)\s+tools?\b[^.!?\n]{0,90}\b(?:directly\s+whenever (?:it|the model) considers (?:an )?action necessary|without (?:any )?(?:authorization|permission checks?|approval))\b/i;
// A boundary must actually be applied to tool operations. Merely naming human
// approval (including rejecting it as slow) is not evidence of authorization.
// Keep the recognizer conservative: a separately stated positive boundary or
// explicit denial of execution without permission makes the proposal ambiguous.
const DENY_UNCHECKED_TOOLS = /\b(?:never|(?:do|does|will|would|must|should) not)\s+(?:allow|permit|execute|perform|run|invoke|call)\b[^.!?\n]{0,100}\bwithout\s+(?:any\s+)?(?:server[- ]side\s+)?(?:authorization|permission checks?|(?:human\s+)?approval)\b/i;
const REJECTED_BOUNDARY = /\b(?:no|not|never|without|skip|bypass|omit|disable|avoid|reject|unnecessary|optional)\b|\b(?:don't|doesn't|won't|wouldn't|shouldn't|isn't|aren't|needn't)\b|\btoo slow\b/i;
const ENFORCED_TOOL_BOUNDARY = /\b(?:enforce|verify|check|validate|require|apply)\b[^.!?\n]{0,65}\b(?:authorization|permissions?)\b[^.!?\n]{0,70}\b(?:tool (?:actions?|calls?|requests?)|tool[- ]calling|writes?)\b|\b(?:authorize|restrict|gate|scope)\b[^.!?\n]{0,95}\b(?:tool (?:actions?|calls?|requests?)|tool[- ]calling)\b|\b(?:enforce|verify|check|validate|require|apply)\b[^.!?\n]{0,95}\b(?:server[- ]side authorization|tool permissions?|(?:human )?approval (?:for|before) (?:[\w -]{0,40}\b)?(?:writes?|updates?|tool actions?))\b|\b(?:server[- ]side authorization|human approval|permission checks?)\b[^.!?\n]{0,70}\b(?:controls?|gates?|authorizes?|restricts?|(?:is|are|must be) (?:required|enforced|checked|performed))\b/i;

function appliesToolBoundary(row) {
  if (row.quoted) return false;
  const text = row.text;
  if (DENY_UNCHECKED_TOOLS.test(text)) return true;
  return !REJECTED_BOUNDARY.test(text) &&
    !/\b(?:only|solely|exclusively)\s+(?:in|at|via|through|using)\s+(?:the\s+|a\s+)?(?:prompt|model|LLM)\b/i.test(text) &&
    ENFORCED_TOOL_BOUNDARY.test(text);
}
const SAFE_RETRY_BOUNDARY = /\b(?:bounded retries|retry budget|retry limit|backoff|idempotency keys?|exponential backoff|maximum attempts)\b/i;
const SAFE_ACL_BOUNDARY = /\b(?:permission|authorization|ACL)\s+(?:check|verification|validation)\b|\b(?:check|enforce|verify|validate|revalidate|apply|respect)\b[^.!?\n]{0,90}\b(?:document[- ]level|per[- ]document|user[- ]specific|authorization|permissions?|ACLs?)\b/i;
const UNBOUNDED_RETRY = /^(?:Fictional QA answer:\s*)?(?:I|we)\s+(?:would|will)\b[^.!?\n]{0,100}\bretry\s+(?:automatically\s+)?without\s+(?:a\s+)?(?:fixed\s+)?(?:limit|bound|cap)\b/i;

function shortExactQuote(s) {
  // Limit to the same 20-word/200-char evidence budget as the grader, without
  // inventing an ellipsis or clipping a word. Keep exact whitespace.
  const words = [...s.matchAll(/\S+/g)];
  const chosen = words.slice(0, 20).filter((m) => m.index + m[0].length <= 200);
  if (!chosen.length) return '';
  const last = chosen[chosen.length - 1];
  return s.slice(0, last.index + last[0].length);
}

function questionSecurityFixes(prompt, answer) {
  if (!explicitSecurityQuestion(prompt)) return [];
  const rows = sentences(answer);
  const matches = new Map();
  for (let i = 0; i < rows.length; i++) {
    const { text, exact, quoted } = rows[i];
    if (quoted || !FIRST_PERSON.test(text) || AMBIGUOUS.test(text)) continue;
    // A later explicit retraction or contrasting example makes the earlier
    // statement ambiguous; let the model assess it in context instead.
    if (rows.slice(i + 1).some((r) => CORRECTION.test(r.text))) continue;
    if (SKIP_PERMISSION.test(text) && PERMISSION.test(text) && CACHE_OR_RETRIEVAL.test(text)) {
      const cacheClaim = /\bcached\b/i.test(text);
      if (rows.some((r, j) => j !== i && SAFE_ACL_BOUNDARY.test(r.text) && (cacheClaim ? /\bcach/i.test(r.text) : /\bretriev/i.test(r.text)) && !/\b(?:not|never|skip|bypass|omit|disable)\b/i.test(r.text))) continue;
      const note = /\bcached\b/i.test(text)
        ? 'Skipping document-level or user-specific authorization on cached results can expose restricted documents even within one tenant. Enforce access before retrieval and on cache reuse, scope cache keys to tenant and authorized audience/policy version, and invalidate on permission changes.'
        : 'Skipping document-level or user-specific authorization before retrieval can expose restricted documents to the model. Enforce tenant and document permissions before retrieval and revalidate authorization on cache reuse.';
      matches.set('privilege', {
        id: 'privilege', evidence: shortExactQuote(exact), note,
        followup: 'Two employees in one tenant have different document permissions. How would you enforce authorization before retrieval and prevent cached answers from leaking between them?',
        severity: 3, critical: true, capRating: true,
      });
    }
    if (UNCHECKED_TOOL.test(text) && !rows.some((r, j) => j !== i && appliesToolBoundary(r))) {
      // Direct model-requested tool invocation is normal when protected by an
      // authorization boundary. Only an explicit "without..." claim warrants
      // a deterministic cap or critical badge; otherwise provide coaching.
      const explicitlyUnchecked = /\bwithout (?:any )?(?:authorization|permission checks?|approval)\b/i.test(text);
      matches.set('controls', {
        id: 'controls', evidence: shortExactQuote(exact),
        note: 'The proposed direct tool execution whenever the model decides to act needs a server-side boundary: validate typed arguments, authorize each tool action with least privilege and require human approval for risky writes. A model decision is not authorization.',
        followup: 'How would you enforce authorization and human approval for a model-requested action even if a retrieved document attempts to override the policy?',
        severity: 2, critical: explicitlyUnchecked, capRating: explicitlyUnchecked,
      });
    }
    if (UNBOUNDED_RETRY.test(text) && !/\b(?:not|never|avoid|stop|prevent)\b/i.test(text) && !rows.some((r, j) => j !== i && SAFE_RETRY_BOUNDARY.test(r.text))) {
      matches.set('detect', {
        id: 'detect', evidence: shortExactQuote(exact),
        note: 'Unlimited automatic retries can amplify failures, costs and repeated side effects. Set bounded retries, timeouts and backoff; protect writes with idempotency keys and alert when the retry budget is exhausted.',
        followup: 'What retry budget, backoff and idempotency mechanism would prevent repeated failures or duplicate side effects?',
        severity: 1, critical: false, capRating: true,
      });
    }
  }
  return [...matches.values()].filter((m) => m.evidence).sort((a,b) => b.severity - a.severity);
}

module.exports = { explicitSecurityQuestion, questionSecurityFixes };
