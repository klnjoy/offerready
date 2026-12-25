/**
 * api/_lib/readinessAi.js — prompts + validators for the Interview Readiness
 * Platform AI actions (gap analysis, JD question generation).
 * ---------------------------------------------------------------------------
 * The endpoint (api/ai.js) owns the OpenAI fetch + auth; this module only
 * builds messages and structurally validates model output, so malformed output
 * is rejected (fail closed) rather than surfaced.
 *
 * Anti-fabrication posture (spec: "Do not fabricate AI"):
 *   - Prompts require grounding in the provided JD/resume signals only.
 *   - No raw resume text is stored anywhere; the caller passes text transiently
 *     for the single analysis call.
 */

'use strict';

const { fence, NOTE } = require('./untrusted');

const { normalizeRequirements, keepStillTrue } = require('./fitEvidence');

// ===========================================================================
// GAP ANALYSIS — resume signals vs JD -> match score + gaps + readiness bands.
// ===========================================================================

const GAP_SYSTEM_PROMPT = [
  'You are a senior technical recruiter and hiring manager. Compare a',
  'candidate against a specific job and report an honest readiness picture.',
  '',
  'You are given the JOB (title + description) and the CANDIDATE (resume text or',
  'distilled resume signals). Judge only what is present. Do not invent',
  'experience the candidate did not state, and do not inflate the match.',
  '',
  'Return STRICT JSON only (no markdown), matching this schema:',
  '{',
  '  "matchScore": integer 0-100,        // overall resume<->JD fit',
  '  "technicalScore": integer 0-100,    // hard-skill / tooling readiness',
  '  "behavioralScore": integer 0-100,   // leadership/communication signals',
  '  "architectureScore": integer 0-100, // system design / scale signals',
  '  "domainScore": integer 0-100,       // domain/industry fit',
  '  "strengths": [string],              // things the candidate clearly has (JD-relevant)',
  '  "missingSkills": [string],          // required skills not evidenced',
  '  "missingKeywords": [string],        // JD keywords absent from the resume',
  '  "missingExperience": [string],      // experience signals the JD wants but resume lacks',
  '  "summary": string,                  // 1-2 sentences, blunt and useful',
  '  "requirements": [                   // the job\'s requirements, max 12, most important first',
  '    { "requirement": string,          // as the job states it, 2-8 words',
  '      "importance": "essential"|"preferred",',
  '      "status": "supported"|"partial"|"missing",',
  '      "evidence": string,             // EXACT quote copied from the resume, max 25 words, or ""',
  '      "why": string,                  // 1 sentence: what the quote shows, or what is missing',
  '      "next": string }                // 1 sentence: an honest next step',
  '  ]',
  '}',
  '',
  'If the resume is thin or missing, score low and say so plainly.',
  '',
  'HOW TO WRITE EACH LIST ITEM (people scan these as chips):',
  '- A short noun phrase, 2 to 6 words, in plain words. No full sentences.',
  '- Name the concrete thing: "Kafka", "C-level stakeholder management",',
  '  "Systems integrator partnerships", not a description of it.',
  '- Never start with filler: "Experience with/in", "Ability to", "Proven track',
  '  record of", "Strong", "Hands-on", "Familiarity with", "Specific",',
  '  "Demonstrated", "Excellent", "Knowledge of".',
  '- strengths: what the resume actually shows, with the evidence in a few',
  '  words, e.g. "Python and AWS data pipelines (15 years)", "OpenAI API in',
  '  production (500 daily users)". Only use numbers that are in the resume.',
  '- missingKeywords: exact terms from the job description (1 to 4 words),',
  '  as written there.',
  '- Do not repeat the same idea in two lists.',
  '- summary: second person ("You..."), 1 to 2 short sentences, no buzzwords.',
  '',
  'REQUIREMENTS (the job-fit explorer):',
  '- List the requirements the JOB DESCRIPTION actually states. Never add one it',
  '  does not support.',
  '- importance: "essential" when the job says required, must, minimum, or it is',
  '  a core responsibility; "preferred" when it says preferred, nice to have,',
  '  bonus, plus, or ideally.',
  '- status "supported": a resume line clearly shows it. "partial": a resume',
  '  line shows something related but weaker (less scope, older, adjacent tool).',
  '  "missing": nothing in the resume shows it.',
  '- evidence: for supported or partial, copy the resume words EXACTLY (max 25',
  '  words). Do not paraphrase, merge lines, or add numbers. If you cannot copy',
  '  a real line, the status is "missing" and evidence is "".',
  '- next: an honest step. If they have real experience the resume omits, say',
  '  to add that real example. If they do not, suggest learning or building it,',
  '  or preparing to discuss transferable work. Never suggest claiming',
  '  experience, titles, tools or results they do not have.',
  '',
  NOTE,
].join('\n');

/**
 * The job's requirements from the last check, so a re-check judges the same
 * list (same wording, same importance) and the score moves only when the
 * resume does. [{ requirement, importance }] or [].
 */
function previousRequirementList(prev) {
  const list = Array.isArray(prev) ? prev : [];
  const out = [];
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const requirement = String(r.requirement || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    if (requirement.length < 2) continue;
    out.push({ requirement, importance: r.importance === 'preferred' ? 'preferred' : 'essential' });
    if (out.length >= 14) break;
  }
  return out;
}

function buildGapUserMessage(input) {
  const { jobTitle, jobDescription, resumeText, resumeSignals, previousRequirements } = input || {};
  const prev = previousRequirementList(previousRequirements);
  const sig = resumeSignals && typeof resumeSignals === 'object' ? resumeSignals : null;
  const sigLines = sig
    ? [
        sig.skills && sig.skills.length ? 'Resume skills: ' + sig.skills.slice(0, 30).join(', ') : '',
        sig.seniority ? 'Resume seniority: ' + sig.seniority : '',
      ].filter(Boolean).join('\n')
    : '';
  return [
    'JOB TITLE: ' + String(jobTitle || 'unspecified').slice(0, 200),
    '',
    'JOB DESCRIPTION:',
    fence('job_description', String(jobDescription || '').slice(0, 6000)),
    '',
    'CANDIDATE RESUME:',
    // 12k chars covers a full two-page resume: bullets near the end (often
    // the ones just tailored) used to be cut off, so a re-check never moved.
    fence('resume', String(resumeText || '').slice(0, 12000) || sigLines || '(no resume provided)'),
    '',
    ...(prev.length >= 3 ? [
      'THIS IS A RE-CHECK OF THE SAME JOB. For "requirements", list exactly these,',
      'with the same wording and importance and in this order, and judge each one',
      'again (status, evidence, why, next) against the resume above:',
      JSON.stringify(prev),
      '',
    ] : []),
    'Compare and return the gap analysis JSON now.',
  ].join('\n');
}

/**
 * The overall match, computed from the requirement rows so it is consistent
 * and explainable: each requirement counts once (essential twice), supported
 * = full credit, partial = half, missing or unverified = none. null when
 * there are too few rows to score (then the model's own number is kept).
 */
function requirementScore(requirements) {
  const rows = Array.isArray(requirements) ? requirements : [];
  if (rows.length < 3) return null;
  let total = 0;
  let got = 0;
  for (const r of rows) {
    const w = r.importance === 'preferred' ? 1 : 2;
    total += w;
    got += w * (r.status === 'supported' ? 1 : r.status === 'partial' ? 0.5 : 0);
  }
  return total ? Math.round((got / total) * 100) : null;
}

function clampInt(n, lo, hi) {
  n = Math.round(Number(n));
  if (!isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}

// Filler some models still add at the start of a chip, removed so every item
// reads as a short label ("Kafka", not "Experience with Kafka").
const FILLER = /^(?:(?:proven|demonstrated|strong|solid|deep|extensive|excellent|hands-on|specific|prior|relevant|direct|good|working|practical)\s+)*(?:track record (?:of|in)\s+|ability to\s+|experience (?:with|in|of|on)\s+|experience\s+(?=[a-z]+ing\b)|familiarity with\s+|knowledge of\s+|understanding of\s+|expertise in\s+|proficiency (?:in|with)\s+)?/i;
function tidy(s) {
  let t = String(s).trim().replace(/\s+/g, ' ').replace(/[.;]+$/, '');
  const cut = t.replace(FILLER, '');
  if (cut.length >= 3) t = cut;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function strArr(v, max) {
  return Array.isArray(v)
    ? v.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim().slice(0, 160)).slice(0, max || 12)
    : [];
}

/** Drop exact repeats (case-insensitive) across the lists, first one wins. */
function dedupeLists(o) {
  const seen = new Set();
  const out = {};
  for (const k of Object.keys(o)) {
    out[k] = o[k].filter((x) => { const n = x.toLowerCase(); if (seen.has(n)) return false; seen.add(n); return true; });
  }
  return out;
}

function validateGap(parsed, resumeText, previousRequirements) {
  if (!parsed || typeof parsed !== 'object') return { ok: false, reason: 'not-object' };
  if (parsed.matchScore == null) return { ok: false, reason: 'no-score' };
  const out = {
    ok: true,
    result: {
      matchScore: clampInt(parsed.matchScore, 0, 100),
      technicalScore: clampInt(parsed.technicalScore, 0, 100),
      behavioralScore: clampInt(parsed.behavioralScore, 0, 100),
      architectureScore: clampInt(parsed.architectureScore, 0, 100),
      domainScore: clampInt(parsed.domainScore, 0, 100),
      ...dedupeLists({
        strengths: strArr(parsed.strengths, 12).map(tidy),
        missingSkills: strArr(parsed.missingSkills, 12).map(tidy),
        missingKeywords: strArr(parsed.missingKeywords, 15).map((k) => String(k).trim().replace(/[.;]+$/, '')),
        missingExperience: strArr(parsed.missingExperience, 10).map(tidy),
      }),
      summary: typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 500) : '',
      requirements: keepStillTrue(normalizeRequirements(parsed.requirements, resumeText || ''), previousRequirements, resumeText || ''),
    },
  };
  // The headline match follows the requirement rows (stable across re-checks).
  const fromRows = requirementScore(out.result.requirements);
  if (fromRows != null) out.result.matchScore = fromRows;
  return out;
}

// ===========================================================================
// QUESTION GENERATION — JD -> categorized interview questions with difficulty.
// ===========================================================================

// Aim for more technical depth in the compact first set, not more questions.
// A first set of 10 sharp questions for THIS job (owner, Nov 7: fewer, more
// relevant); "Get more questions" adds another set that doesn't repeat it.
const QUESTION_TARGETS = {
  technical: 5,
  behavioral: 2,
  system_design: 2,
  leadership: 1,
};
const VALID_CATEGORIES = Object.keys(QUESTION_TARGETS);
/** The fewest questions that still make a set (fewer than 10 is fine). */
const MIN_QUESTIONS = 4;
const VALID_DIFFICULTY = ['easy', 'medium', 'hard'];

const QUESTIONS_SYSTEM_PROMPT = [
  'You are an interview panel designing questions for a SPECIFIC job. Generate',
  'realistic questions this candidate would actually be asked, grounded in the',
  'job description. Do not invent proprietary company details.',
  '',
  'Produce STRICT JSON only (no markdown):',
  '{',
  '  "questions": [',
  '    { "category": "technical"|"behavioral"|"system_design"|"leadership",',
  '      "difficulty": "easy"|"medium"|"hard",',
  '      "area": string,',
  '      "prompt": string,',
  '      "points": [string],',
  '      "model_answer": string }',
  '  ]',
  '}',
  '',
  'At most: ' + Object.keys(QUESTION_TARGETS).map((c) => QUESTION_TARGETS[c] + ' ' + c).join(', ') + ' (10 in all).',
  'FEWER IS FINE (owner, Nov 10): ask only questions this job really supports.',
  'If the job description supports 6 good questions, return 6. Never pad the set',
  'to reach a count, and never add a generic question to fill a bucket.',
  'Technical questions must reference the actual skills/tech in the JD. System',
  'design questions must be scenario-based. Behavioral/leadership must be STAR-',
  'style. Vary difficulty realistically for the role seniority.',
  '',
  'HOW REAL INTERVIEWERS ASK (follow this):',
  '- QUALITY OVER COUNT: every question must be one THIS employer would ask for',
  '  THIS role. Tie each one to a duty, tool, requirement or situation named in',
  '  the job description (say which in "area"). If you cannot point to it in',
  '  the job description, do not ask it. Never ask the generic set every company',
  '  asks (tell me about yourself, strengths and weaknesses, a conflict with a',
  '  coworker, where do you see yourself) unless it is framed around a named',
  '  duty of this job.',
  '- Order: the job\'s must-have requirements first, then the gaps listed below.',
  '  One question per core area before any area gets a second.',
  '- Before writing, privately map the JD to 4-8 essential requirement clusters,',
  '  including named platforms, specific services/frameworks, deliverables, and',
  '  operating constraints. Distinguish must-haves from nice-to-haves.',
  '  Cover the highest-priority clusters across distinct questions. Do not ask',
  '  a second broad ingestion/architecture question while another explicit core',
  '  requirement remains untested. Combine tightly related requirements in one',
  '  scenario rather than increasing the question count. Give each area a short,',
  '  accurate label; reuse a label only for a genuinely different depth of test.',
  '- For experienced and senior engineering roles, most technical and system',
  '  design questions should be concrete work scenarios: a symptom or constraint,',
  '  the named tools/requirements, the decision to make, and how to verify it.',
  '  Ask for failure diagnosis, safe recovery, performance/cost, security or',
  '  operational trade-offs when the JD supports them, not only definitions.',
  '  Use clearly hypothetical data, failure rates or latency targets if useful;',
  '  never pretend those numbers describe the actual employer.',
  '- When a JD explicitly names specific mechanisms (for example dbt incremental',
  '  models, Snowflake Streams and Tasks, or retrieval recall and cost budgets),',
  '  test the mechanisms and their application, not merely the umbrella term.',
  '  These are examples, not a required stack; never inject them into unrelated',
  '  roles. Scale the depth to the role, including foundation-level jobs.',
  '- Technical questions test knowledge and approach, the way interviewers really',
  '  ask: "How does X work?", "X vs Y: when would you use each?", "How would you',
  '  build / scale / secure X?", "What happens when X fails?", "Write code that…".',
  '  At most ONE technical question may be "describe your experience with…".',
  '- When the JD lists alternatives ("Java or Node.js", "AWS or Azure"), do not',
  '  build questions around the alternatives; ask about the role\'s core instead.',
  '- System design: a concrete scenario with scale (users, documents, latency),',
  '  a failure or business constraint, and a check of whether the design works.',
  '- Behavioral/leadership: ask about a distinct responsibility the JD supports;',
  '  allow transferable examples and do not assume the candidate already led a',
  '  team or experienced a particular incident. Fewer is fine.',
  '- "points": 3-5 short bullets a STRONG answer covers, from general expert',
  '  knowledge (not the candidate\'s resume): the mechanism, the trade-off, the',
  '  numbers or checks that matter, the common mistake. For behavioral and',
  '  leadership, the points are what the story must show (scope, own actions,',
  '  result with a number), never invented facts about the candidate.',
  '- Points for a question about a named tool or platform use that tool\'s own',
  '  parts by their real names (its objects, services, settings), never lines',
  '  that would fit any tool ("use logging", "add retries"). Never invent a',
  '  feature: if unsure it exists, describe the step without naming one.',
  '- "model_answer": a concrete sample answer for THIS job, grounded in the',
  '  JD\'s stack and scenario and consistent with the question\'s own points;',
  '  3-5 sentences, roughly 120 words. Technical and system-design answers',
  '  name the real services, steps, trade-offs and checks; behavioral and',
  '  leadership answers are a sample STAR story set in THIS job\'s world,',
  '  clearly a sample the candidate adapts.',
  '- HARD RULE (never break it): never invent the candidate\'s employers,',
  '  projects, metrics, or personal history — no "At my previous company I…"',
  '  claims about the candidate. The answer is a sample the candidate adapts,',
  '  not a fabricated history.',
  '',
  NOTE,
].join('\n');

// Short, de-duped list helper for prompt context (cap count + per-item length).
function ctxList(arr, max, itemLen) {
  if (!Array.isArray(arr)) return [];
  const seen = {};
  const out = [];
  for (const raw of arr) {
    const v = (typeof raw === 'string' ? raw : (raw && (raw.name || raw.title || raw.requirement || raw.skill)) || '');
    const s = String(v || '').trim();
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen[key]) continue;
    seen[key] = 1;
    out.push(s.slice(0, itemLen || 80));
    if (out.length >= (max || 12)) break;
  }
  return out;
}

/**
 * Build the question-generation user message. Beyond the JD, we now inject the
 * ANALYZED JOB CONTEXT when available — required technologies, core skills, and
 * the gap-analysis focus (missing skills / keywords / experience). This makes a
 * Data Engineer set materially differ from an AI Engineer set even when the JD
 * prose is similar, and biases questions toward the candidate's actual gaps.
 * The output schema and maximum ten-question set remain unchanged.
 */
function buildQuestionsUserMessage(input) {
  const {
    jobTitle, seniority, jobDescription,
    technologies, coreSkills, missingSkills, missingKeywords, missingExperience, avoid, otherJobs, company,
  } = input || {};
  const otherList = Array.isArray(otherJobs) ? otherJobs.filter((x) => typeof x === 'string' && x.trim()).slice(0, 30).map((x) => x.trim().slice(0, 140)) : [];
  const counts = Object.keys(QUESTION_TARGETS).map((c) => QUESTION_TARGETS[c] + ' ' + c).join(', ');
  const avoidList = Array.isArray(avoid) ? avoid.filter((x) => typeof x === 'string' && x.trim()).slice(0, 60).map((x) => x.trim().slice(0, 160)) : [];

  const techs = ctxList(technologies, 15, 60);
  const skills = ctxList(coreSkills, 15, 80);
  const gapFocus = ctxList(
    [].concat(missingSkills || [], missingKeywords || [], missingExperience || []),
    15, 80
  );

  return [
    'JOB TITLE: ' + String(jobTitle || 'unspecified').slice(0, 200),
    company ? 'COMPANY: ' + String(company).slice(0, 120) : '',
    seniority ? 'SENIORITY: ' + String(seniority).slice(0, 120) : '',
    techs.length ? 'REQUIRED TECHNOLOGIES: ' + techs.join(', ') : '',
    skills.length ? 'CORE SKILLS: ' + skills.join(', ') : '',
    gapFocus.length ? 'GAP-ANALYSIS FOCUS (prioritize questions that probe these): ' + gapFocus.join(', ') : '',
    '',
    'JOB DESCRIPTION:',
    fence('job_description', String(jobDescription || '').slice(0, 6000)),
    '',
    'Ground EVERY question in the role above: name its specific technologies,',
    'skills, and gap-focus areas. Technical and system-design questions must be',
    'specific to this stack (not generic). Before returning, check whether the',
    'set covers distinct essential JD requirements, includes role-supported failure',
    'diagnosis/trade-offs, and avoids lightly rephrased questions. Favor concrete',
    'skills and deliverables over generic breadth. Behavioral and leadership questions',
    'must name a responsibility or situation from THIS job description (not the',
    'generic set every company asks). Generate the question set as JSON now',
    '(at most ' + counts + '; fewer is fine, never pad).',
    otherList.length ? '\nQUESTIONS FROM THE CANDIDATE\'S OTHER JOBS (do NOT reuse or lightly rephrase these; this job needs its own set):\n' + otherList.map((x) => '- ' + x).join('\n') : '',
    avoidList.length ? '\nALREADY ASKED (the candidate has these; do NOT repeat or rephrase them. Cover different topics, scenarios and depths of the same job):\n' + avoidList.map((x) => '- ' + x).join('\n') : '',
  ].filter(Boolean).join('\n');
}

function validateQuestions(parsed) {
  if (!parsed || typeof parsed !== 'object') return { ok: false, reason: 'not-object' };
  const raw = Array.isArray(parsed.questions) ? parsed.questions : null;
  if (!raw) return { ok: false, reason: 'no-questions' };

  const clean = [];
  const counts = {};
  const seenPrompts = new Set();
  for (const q of raw) {
    if (!q || typeof q !== 'object') continue;
    let category = String(q.category || '').toLowerCase().replace(/[\s-]+/g, '_');
    if (VALID_CATEGORIES.indexOf(category) === -1) continue;
    const prompt = typeof q.prompt === 'string' ? q.prompt.trim().slice(0, 600) : '';
    const key = questionKey(prompt);
    if (!key || seenPrompts.has(key)) continue;
    seenPrompts.add(key);
    // A "tell me about a time" story question is behavioral, whatever the
    // model labelled it (a mislabel steers the weakest-area advice wrong).
    if (category === 'technical' && /\b(tell me about a time|(?:give|share|describe|walk me through)\s+(?:me\s+)?(?:an?\s+)?(?:example|time|situation)\b|an example of a time|a time when you)/i.test(prompt)) category = 'behavioral';
    let difficulty = String(q.difficulty || 'medium').toLowerCase();
    if (VALID_DIFFICULTY.indexOf(difficulty) === -1) difficulty = 'medium';
    const points = (Array.isArray(q.points) ? q.points : [])
      .map((x) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').replace(/^[-*•\d.)\s]+/, '').trim().slice(0, 200) : ''))
      .filter(Boolean).slice(0, 5);
    const area = typeof q.area === 'string' ? q.area.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    // Optional: a set still validates when an answer is missing (the app
    // shows its outline instead). When present, keep it, sliced to 2000
    // chars to match what saveQuestions persists.
    const modelAnswer = typeof q.model_answer === 'string'
      ? q.model_answer.replace(/\s+/g, ' ').trim().slice(0, 2000)
      : '';
    const item = { category, difficulty, prompt: prompt.slice(0, 600) };
    if (area) item.area = area;
    // Saved and shown as the question's "signals": what a strong answer covers
    // (the app already shows these as "Make sure you cover" and grades against them).
    if (points.length) item.signals = points;
    if (modelAnswer) item.model_answer = modelAnswer;
    clean.push(item);
    counts[category] = (counts[category] || 0) + 1;
  }

  // Fewer than 10 is fine (owner, Nov 10): a set needs only a few real
  // questions, including at least one technical one. Never more than 10.
  const total = VALID_CATEGORIES.reduce((n, c) => n + QUESTION_TARGETS[c], 0);
  const kept = [];
  const used = {};
  for (const q of clean) {
    if (kept.length >= total) break;
    if ((used[q.category] || 0) >= QUESTION_TARGETS[q.category] + 2) continue;
    used[q.category] = (used[q.category] || 0) + 1;
    kept.push(q);
  }
  if (kept.length < MIN_QUESTIONS || !(used.technical > 0)) return { ok: false, reason: 'insufficient', counts: counts };

  return { ok: true, questions: kept, counts: used };
}

// ===========================================================================
// MODEL-ANSWER BACKFILL — one sample answer per already-saved question.
// ===========================================================================

// Matching rule for backfilled answers: the saved question's own prompt,
// normalized the way the "more" path keys prompts (lowercase, punctuation
// and whitespace collapsed). An answer whose key matches no saved question
// is dropped — a near match would be a different question's answer.
function questionKey(t) {
  return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const MODEL_ANSWERS_SYSTEM_PROMPT = [
  'You are an interview panel writing sample answers for questions this',
  'candidate will actually be asked for a SPECIFIC job. Each answer is for',
  'the question printed above it, grounded in the job description. Do not',
  'invent proprietary company details.',
  '',
  'Return STRICT JSON only (no markdown):',
  '{',
  '  "answers": [',
  '    { "prompt": string, "model_answer": string }',
  '  ]',
  '}',
  '',
  'Return one entry per question given, in the same order, copying each',
  '"prompt" back EXACTLY as printed (word for word) so it can be matched to',
  'the saved question. Never answer a question that was not given.',
  '',
  'HOW TO WRITE EACH "model_answer":',
  '- A concrete sample answer for THIS job, grounded in the JD\'s stack and',
  '  scenario; 3-5 sentences, roughly 120 words. Technical and system-design',
  '  answers name the real services, steps, trade-offs and checks; behavioral',
  '  and leadership answers are a sample STAR story set in THIS job\'s world,',
  '  clearly a sample the candidate adapts.',
  '- Never invent a feature: if unsure it exists, describe the step without',
  '  naming one. Use the question\'s own points (given with it) as the spine',
  '  of the answer where they are provided.',
  '- HARD RULE (never break it): never invent the candidate\'s employers,',
  '  projects, metrics, or personal history — no "At my previous company I…"',
  '  claims about the candidate. The answer is a sample the candidate adapts,',
  '  not a fabricated history.',
  '',
  NOTE,
].join('\n');

/**
 * Build the backfill user message: the JD plus the exact saved questions
 * (with each question's own "strong answer covers" points, where it has
 * them). Only questions without a saved answer are passed in.
 */
function buildModelAnswersUserMessage(input) {
  const { jobTitle, jobDescription, company, questions } = input || {};
  const list = (Array.isArray(questions) ? questions : []).slice(0, 60).map((q, i) => {
    const prompt = String((q && q.prompt) || '').trim().slice(0, 600);
    if (!prompt) return '';
    const pts = Array.isArray(q && q.signals)
      ? q.signals.filter((x) => typeof x === 'string' && x.trim()).slice(0, 5)
      : [];
    return (i + 1) + '. ' + prompt + (pts.length
      ? '\n   Strong answer covers: ' + pts.map((x) => x.trim().slice(0, 200)).join('; ')
      : '');
  }).filter(Boolean);
  return [
    'JOB TITLE: ' + String(jobTitle || 'unspecified').slice(0, 200),
    company ? 'COMPANY: ' + String(company).slice(0, 120) : '',
    '',
    'JOB DESCRIPTION:',
    fence('job_description', String(jobDescription || '').slice(0, 6000)),
    '',
    'QUESTIONS (write one model answer per question, copying each prompt back exactly):',
    list.join('\n'),
  ].filter(Boolean).join('\n');
}

/**
 * Keep only answers that match a saved question (by questionKey) and carry
 * a non-empty answer; each returned entry carries the SAVED prompt verbatim
 * so the caller can merge by exact prompt. Fail-closed when nothing
 * survives: a partial set is fine, an empty one is not.
 */
function validateModelAnswers(parsed, questions) {
  if (!parsed || typeof parsed !== 'object') return { ok: false, reason: 'not-object' };
  const raw = Array.isArray(parsed.answers) ? parsed.answers : null;
  if (!raw) return { ok: false, reason: 'no-answers' };
  const saved = new Map();
  for (const q of Array.isArray(questions) ? questions : []) {
    const k = questionKey(q && q.prompt);
    if (k && !saved.has(k)) saved.set(k, String(q.prompt || '').trim());
  }
  const seen = new Set();
  const answers = [];
  for (const a of raw) {
    if (!a || typeof a !== 'object') continue;
    const k = questionKey(a.prompt);
    if (!k || !saved.has(k) || seen.has(k)) continue;
    const modelAnswer = typeof a.model_answer === 'string'
      ? a.model_answer.replace(/\s+/g, ' ').trim().slice(0, 2000)
      : '';
    if (!modelAnswer) continue;
    seen.add(k);
    answers.push({ prompt: saved.get(k), model_answer: modelAnswer });
  }
  if (!answers.length) return { ok: false, reason: 'no-answers' };
  return { ok: true, answers };
}

module.exports = {
  GAP_SYSTEM_PROMPT,
  buildGapUserMessage,
  validateGap,
  requirementScore,
  QUESTIONS_SYSTEM_PROMPT,
  buildQuestionsUserMessage,
  validateQuestions,
  MODEL_ANSWERS_SYSTEM_PROMPT,
  buildModelAnswersUserMessage,
  validateModelAnswers,
  questionKey,
  QUESTION_TARGETS,
  VALID_CATEGORIES,
  ctxList,
};
