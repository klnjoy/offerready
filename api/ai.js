/**
 * POST /api/ai  (Vercel serverless function) — Interview Readiness AI router.
 * ---------------------------------------------------------------------------
 * A single endpoint that fans out to several AI actions, so the platform can
 * grow features without adding a serverless function per feature (Vercel Hobby
 * caps at 12). Dispatch on body.action:
 *
 *   analyze_jd         -> structured JD analysis (free accounts; before sign-in, a free
 *                         preview: a few per network per day, migration 0026)
 *   gap_analysis       -> resume-vs-JD match score + gaps (auth required)
 *   generate_questions -> categorized interview questions from a JD (auth required)
 *   generate_model_answers -> sample model answer per saved question (auth required)
 *   topic_questions    -> 5 fresh AI questions + answers on one bank topic (auth required)
 *   import_job_url     -> fetch a job posting from a link (sign-in optional, no LLM;
 *                         20/min per IP; see api/_lib/jobImport.js for the SSRF guards)
 *
 * Security / cost posture (mirrors analyze-job.js):
 *   - OPENAI_API_KEY is server-side only. Bounded, reserved LLM calls; no raw résumé storage.
 *   - Inputs length-capped; raw JD/resume never logged.
 *   - Model output structurally validated; malformed -> fail closed.
 *   - gap_analysis / generate_questions / generate_model_answers require a
 *     verified Supabase JWT. They do
 *     NOT require Pro (gap analysis + question generation are core funnel value,
 *     shown before the paywall per the product's "value before signup" stance);
 *     persistence + Pro-only depth live behind their own gates elsewhere.
 *   - Plans (api/_lib/plans.js): analyze_jd needs a signed-in user (401
 *     {error, signin:true} otherwise) and counts toward the monthly `analyses`
 *     quota (403 {upgrade:true,...} when over; recorded only after a
 *     successful analysis).
 *   - Rate limit (api/_lib/rateLimit.js): best-effort per instance, per IP and
 *     per user; 429 + Retry-After.
 */

'use strict';

const { setCors, send } = require('./_lib/http');
const { getUser, bearerToken } = require('./_lib/supabaseAuth');
const { checkQuota, recordUse, quotaError } = require('./_lib/plans');
const rateLimit = require('./_lib/rateLimit');
const { SYSTEM_PROMPT: JD_SYSTEM_PROMPT, buildUserMessage: buildJdUserMessage } = require('./_lib/prompt');
const { validateInput, safeParseModelJson, normalizeAnalysis } = require('./_lib/validate');
const { mapSkillsToResources, lookupResource } = require('./_lib/skillMap');
const {
  QUESTIONS_SYSTEM_PROMPT, buildQuestionsUserMessage, validateQuestions,
  MODEL_ANSWERS_SYSTEM_PROMPT, buildModelAnswersUserMessage, validateModelAnswers,
} = require('./_lib/readinessAi');
const FIT = require('./_lib/fitInventory');
const FIT_RESPONSE = require('./_lib/fitResponseSchema');
const { touchJobStats, getJob } = require('./_lib/jobs');
const {
  ownsJob, saveGapAnalysis, saveQuestions, getGapAnalysis, getQuestions, getOtherJobPrompts,
  getPracticeSessions, computeReadiness, saveProgressSnapshot,
} = require('./_lib/readiness');
const { importJobUrl } = require('./_lib/jobImport');
const COPILOT = require('./_lib/copilot');
const TOPIC_Q = require('./_lib/topicQuestions');
const signedAiBudget = require('./_lib/signedAiBudget');
const aiCost = require('./_lib/aiCost');
const providerThrottle = require('./_lib/providerThrottle');

const DEFAULT_MODEL = 'gpt-4o-mini';
const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';
const REQUEST_TIMEOUT_MS = 45000;

/** One OpenAI JSON call. Returns { ok, content } or { ok:false, status, error }.
 * `feature` and `userId` label the cost row (api/_lib/aiCost.js). */
async function callOpenAI(system, user, maxTokens, temperature, feature, userId, timeoutMs = REQUEST_TIMEOUT_MS, responseFormat = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1,Math.min(REQUEST_TIMEOUT_MS,timeoutMs)));
  const t0 = Date.now();
  try {
    const resp = await fetch(OPENAI_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || DEFAULT_MODEL,
        temperature: typeof temperature === 'number' ? temperature : 0.3,
        max_tokens: maxTokens,
        response_format: responseFormat || { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    if (resp.status === 429) return { ok: false, status: 429, throttle: await providerThrottle.classify429(resp) };
    if (!resp.ok) {
      console.error(`OpenAI non-OK status (ai): ${resp.status}`);
      return { ok: false, status: 502, error: 'The AI service returned an error. Please try again.' };
    }
    const data = await resp.json();
    await aiCost.track(feature || 'other', data, t0, userId);
    const choice = data && data.choices && data.choices[0];
    const content = choice && choice.message ? choice.message.content : '';
    // The provider's strict schema applies to complete, non-refused output.
    // Only the fit pipeline opts in; other routes keep their existing JSON mode.
    if(responseFormat && (!choice || choice.finish_reason !== 'stop' || choice.message?.refusal || typeof content !== 'string' || !content.trim())){
      const structuralReason=choice?.message?.refusal?'provider_refusal':choice?.finish_reason==='length'?'provider_truncated':choice?.finish_reason==='content_filter'?'provider_content_filter':!choice||choice.finish_reason!=='stop'?'provider_incomplete':'provider_empty_response';
      return {ok:false,status:502,structuralReason};
    }
    return { ok: true, content, model: (data && data.model) || (process.env.OPENAI_MODEL || DEFAULT_MODEL) };
  } catch (err) {
    if (err && err.name === 'AbortError') return { ok: false, status: 504, error: 'The AI request timed out. Please try again.' };
    console.error('ai router failure:', err && err.name);
    return { ok: false, status: 500, error: 'Something went wrong. Please try again.' };
  } finally {
    clearTimeout(timer);
  }
}

// A provider stop is not the account's plan quota. Preserve its non-retryable
// contract across every router branch, including a failed corrective retry.
function sendModelFailure(res, out) {
  if (out.throttle) providerThrottle.sendThrottle(res, out.throttle);
  else send(res, out.status, { error: out.error });
}

/** analyze_jd — same output shape as /api/analyze-job (with resource mapping). */
function attachResources(analysis) {
  const tags = new Set();
  (analysis.preparationPlan || []).forEach((p) => (p.skills || []).forEach((s) => tags.add(s)));
  (analysis.coreSkills || []).forEach((s) => tags.add(typeof s === 'string' ? s : s.name));
  (analysis.technologies || []).forEach((t) => tags.add(t));
  const resources = mapSkillsToResources(Array.from(tags).filter(Boolean));
  const plan = (analysis.preparationPlan || []).map((p) => {
    let resource = null;
    for (const s of p.skills || []) { resource = lookupResource(s); if (resource) break; }
    return Object.assign({}, p, { resource: resource || null });
  });
  return Object.assign({}, analysis, { preparationPlan: plan, offerReadyResources: resources });
}

/**
 * May this visitor (not signed in) have a free analysis now? Counts it if so.
 * The network is a one-way hash of the IP address with a server secret; the
 * address is never stored. Limits: ANON_PREVIEWS_PER_NETWORK (default 2) and
 * ANON_PREVIEWS_PER_DAY in total (default 300). False on any doubt.
 */
async function takeAnonPreview(req) {
  try {
    const url = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const ip = rateLimit.clientIp(req);
    if (!url || !key || !ip || ip === 'unknown') return false;
    const salt = process.env.ANON_PREVIEW_SALT || key;
    const netKey = require('crypto').createHash('sha256').update(salt + ':' + ip).digest('hex');
    const perKey = Math.max(0, Math.round(Number(process.env.ANON_PREVIEWS_PER_NETWORK) || 2));
    const perDay = Math.max(0, Math.round(Number(process.env.ANON_PREVIEWS_PER_DAY) || 300));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(url + '/rest/v1/rpc/take_anon_preview', {
        method: 'POST', signal: controller.signal,
        headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_key: netKey, p_per_key: perKey, p_per_day: perDay }),
      });
      if (!resp.ok) return false;
      return (await resp.json()) === true;
    } finally { clearTimeout(timer); }
  } catch (_) {
    return false;
  }
}

async function handleAnalyzeJd(body, res, user, extra) {
  const v = validateInput(body);
  if (!v.ok) { send(res, v.status, { error: v.error }); return; }
  // Monthly quota (the handler only reaches here with a user). Fails open on
  // storage errors.
  if (user) {
    const q = await checkQuota(user.id, 'analyses');
    if (!q.ok) { send(res, 403, quotaError(q, 'analyses')); return; }
  }
  const { jobDescription, targetRole, resume } = v.value;
  // Token budget: the analysis JSON is large (roleSummary + several arrays +
  // preparationPlan). With a resume it ALSO returns the per-requirement
  // `alignment` rows, so the output is materially bigger. 1800 tokens could
  // truncate the JSON mid-object -> response_format json_object stays valid
  // ONLY if it completes, so a cut-off response fails to parse and surfaces as
  // "The analysis could not be understood". Give it ample headroom (more when a
  // resume is present). gpt-4o-mini supports up to 16k output tokens.
  const analyzeMaxTokens = resume ? 4000 : 2600;
  if (user && !await signedAiBudget.enforce(res, user.id)) return;
  const out = await callOpenAI(JD_SYSTEM_PROMPT, buildJdUserMessage({ jobDescription, targetRole, resume }), analyzeMaxTokens, 0.2, 'analyze_job', user && user.id);
  if (!out.ok) { sendModelFailure(res, out); return; }
  const parsed = safeParseModelJson(out.content);
  if (!parsed) {
    // Valid-JSON mode is on, so a parse failure almost always means truncation
    // (hit max_tokens) or an empty body. Log length to disambiguate in prod.
    console.error('[analyze_jd] unparseable model content', JSON.stringify({
      len: (out.content || '').length, hadResume: Boolean(resume),
    }));
    send(res, 502, { error: 'The analysis could not be understood. Please try again.' }); return;
  }
  const analysis = attachResources(normalizeAnalysis(parsed, Boolean(resume)));
  if (user) await recordUse(user.id, 'analyses'); // only after a successful analysis
  send(res, 200, Object.assign({ ok: true, action: 'analyze_jd', analysis }, extra && extra.preview ? { preview: true } : {}));
}

async function handleGapAnalysis(body, res, user) {
  const start = Date.now();
  const gapJobId = body.job_id || body.jobId;
  let jobDescription = String(body.jobDescription || '');
  let jobTitle=body.jobTitle||body.targetRole;
  let owned=false, prior=null;
  if (gapJobId) {
    // A saved role is scored against its persisted posting, never a
    // shortened/substituted request or AI-generated role summary.
    let savedJob;
    try { savedJob=await getJob(user.id,gapJobId); } catch (_) { send(res,503,{error:'Could not load the saved job. Please try again.'});return; }
    if(!savedJob){send(res,404,{error:'Job not found.'});return;}
    owned=true;jobDescription=String(savedJob.job_description||'');jobTitle=savedJob.title||jobTitle;
    if(jobDescription.trim().length<30){send(res,400,{error:'The saved job lacks the original posting. Add the full company job description to a new plan to check fit.'});return;}
    try{const row=await getGapAnalysis(user.id,gapJobId);prior=row&&row.result;}catch(_){prior=null;}
  }
  if(jobDescription.trim().length<30){send(res,400,{error:'A job description is required for gap analysis.'});return;}
  const units=FIT.unitsFor(jobDescription);
  const resume=String(body.resumeText||body.resume||'');
  if(!units||resume.length>FIT.MAX_RESUME){send(res,400,{error:'The complete posting or résumé is too long or has unsupported formatting. Please supply a complete, readable posting and résumé.'});return;}
  let inventory = FIT.reuseInventory(prior,units,jobDescription,user.id,gapJobId,process.env.SUPABASE_SERVICE_ROLE_KEY);
  // Reserve every possible provider call before contacting the model.
  // Every new posting gets a second, candidate-blind source audit.
  // All calls stay sequential so a provider spend/rate stop prevents later
  // calls. The unchanged whole-chain deadline bounds latency. Rechecks
  // of a signed inventory use only the two evidence calls as before.
  const auditInventory = !inventory && FIT.needsInventoryAudit(units);
  if (!await signedAiBudget.enforce(res,user.id,2)) return;
  if (!inventory && !await signedAiBudget.enforce(res,user.id,auditInventory?2:1)) return;
  const fail = (stage, diagnostic={reason:'invalid_shape'})=>{
    // Emit only bounded, structural diagnostics. No candidate, posting or model text.
    console.warn('[resume_match_verification_failed]',JSON.stringify({stage,...diagnostic,unitCount:units.length,criterionCount:inventory?.criteria?.length||0}));
    send(res,502,{code:'fit_unverified',error:'Could not verify every company requirement and résumé claim. Your previous result is unchanged. Please try again.'});
  };
  // Bound the whole chain within Vercel's 60s route budget, leaving time to
  // persist. A timeout or provider stop never yields a partial high score.
  const invoke = async(system,message,tokens,feature,responseFormat)=>{
    const remaining=50000-(Date.now()-start);
    if(remaining<=0)return {ok:false,status:504,error:'The fit check timed out. Your previous result is unchanged.'};
    return callOpenAI(system,message,tokens,0,feature,user.id,remaining,responseFormat);
  };
  const modelFailure=(out,stage)=>{
    if(out.structuralReason)fail(stage,{reason:out.structuralReason});
    else sendModelFailure(res,out);
  };
  if (!inventory) {
    const message=FIT.extractMessage(jobTitle,units);
    const schema=FIT_RESPONSE.inventoryFormat(units);
    const extracted=await invoke(FIT.EXTRACT,message,4000,'resume_match_inventory',schema);
    if(!extracted.ok){modelFailure(extracted,'inventory_extract');return;}
    const extractedRows=FIT_RESPONSE.decodeInventory(extracted.content,units);
    if(extractedRows.error){fail('inventory_extract',extractedRows.error);return;}
    const first=FIT.validateInventory(extractedRows.data,units,jobDescription);
    if(!first){fail('inventory_extract',{reason:'invalid_inventory_count'});return;}
    if(auditInventory){
      const audited=await invoke(FIT.AUDIT_INVENTORY,message,4000,'resume_match_inventory_audit',FIT_RESPONSE.auditFormat(units));
      if(!audited.ok){modelFailure(audited,'inventory_audit');return;}
      const auditedRows=FIT_RESPONSE.decodeInventory(audited.content,units,{sourceAudit:true});
      if(auditedRows.error){fail('inventory_audit',auditedRows.error);return;}
      const independent=FIT.validateInventory(auditedRows.data,units,jobDescription);
      if(!independent){fail('inventory_audit',{reason:'invalid_inventory_count'});return;}
      inventory=FIT.chooseAuditedInventory(first,independent);
      if(!inventory){fail('inventory_audit',{reason:'inventory_disagreement_shape'});return;}
    }else inventory=first;
  }
  const out=await invoke(FIT.MATCH,FIT.matchMessage(inventory,resume),7600,'resume_match',FIT_RESPONSE.matchFormat(inventory.criteria));
  if(!out.ok){modelFailure(out,'evidence_match');return;}
  const decodedMatch=FIT_RESPONSE.decodeMatch(out.content,inventory.criteria);
  if(decodedMatch.error){fail('evidence_match',decodedMatch.error);return;}
  let rows=FIT.validateRows(decodedMatch.data,inventory.criteria,resume);
  if(!rows){fail('evidence_match');return;}
  // Review all verdicts, including missing ones; disagreement never silently
  // grants extra credit or pretends a possibly valid skill is definitely absent.
  const verified=await invoke(FIT.VERIFY,FIT.verifyMessage(rows,resume,units,inventory),6000,'resume_match_verify',FIT_RESPONSE.verifyFormat(rows,units));
  if(!verified.ok){modelFailure(verified,'final_verification');return;}
  const decodedVerify=FIT_RESPONSE.decodeVerify(verified.content,rows,units);
  if(decodedVerify.error){fail('final_verification',decodedVerify.error);return;}
  const verdict=decodedVerify.data;
  const reason=FIT.verificationFailure(verdict,rows,units);
  if(reason){fail('final_verification',reason);return;}
  const checked=FIT.verifyRows(verdict,rows);
  if(!checked){fail('final_verification');return;}
  rows=rows.map(r=>checked.get(r.id));
  const result={ok:true,result:FIT.finalizeMatch(inventory,rows,user.id,owned?gapJobId:null,process.env.SUPABASE_SERVICE_ROLE_KEY)};

  // Persist to the job when a job_id is supplied and owned by this user.
  // Persistence is the source of truth; the client no longer keeps its own copy.
  let saved = false;
  const jobId = body.job_id || body.jobId;
  if (jobId && owned) {
    const row = await saveGapAnalysis(user.id, jobId, result.result, out.model || null);
    saved = !!row;
    // Snapshot the readiness ONLY after the gap row is persisted. Compute from
    // the saved gap + the job's existing practice (server records, never client
    // scores). Idempotent per saved gap row so a retry can't double-append.
    if (saved && row) {
      try {
        const practice = await getPracticeSessions(user.id, jobId, 50);
        const snap = computeReadiness(row, practice);
        snap.source = 'gap_analysis_completed';
        snap.dedupeKey = 'gap:' + row.id;
        await saveProgressSnapshot(user.id, jobId, snap);
      } catch (_e) { /* snapshot is best-effort; gap save already succeeded */ }
      // Keep the My Jobs list card truthful: reflect the persisted gap count
      // (missing skills + keywords) and mark prep as started. Best-effort sync
      // of already-persisted facts — not a new metric or formula.
      try {
        const gr = result.result || {};
        const gapsCount = ((gr.missingSkills || []).length)
          + ((gr.missingKeywords || []).length)
          + ((gr.missingExperience || []).length);
        await touchJobStats(user.id, jobId, { gapsCount: gapsCount, prepProgress: 25 });
      } catch (_e) { /* card-sync is best-effort */ }
    }
  }
  send(res, 200, { ok: true, action: 'gap_analysis', result: result.result, job_id: jobId || null, saved: saved });
}

async function handleGenerateQuestions(body, res, user) {
  const jobDescription = String(body.jobDescription || '');
  if (jobDescription.trim().length < 30) { send(res, 400, { error: 'A job description is required to generate questions.' }); return; }

  // Enrich the prompt with the ANALYZED JOB CONTEXT so questions are grounded
  // in THIS role's stack + gaps (not generic/reused). Technologies + core
  // skills come from the client-supplied analysis; the gap focus (missing
  // skills/keywords/experience) is read from the PERSISTED gap_analysis for an
  // owned job (authoritative), falling back to any client-supplied gap.
  const jobId = body.job_id || body.jobId;
  const analysis = (body.analysis && typeof body.analysis === 'object') ? body.analysis : {};
  let gapResult = (body.gap && typeof body.gap === 'object') ? body.gap : null;
  if (jobId && (await ownsJob(user.id, jobId))) {
    try {
      const gapRow = await getGapAnalysis(user.id, jobId);
      if (gapRow && gapRow.result) gapResult = gapRow.result;
    } catch (_e) { /* best-effort enrichment */ }
  }

  // "more": keep the saved set (and its practice marks) and add NEW questions
  // that don't repeat it.
  const more = body.mode === 'more';
  const owned = !!(jobId && (await ownsJob(user.id, jobId)));
  let existing = [];
  if (more && owned) {
    try { existing = await getQuestions(user.id, jobId); } catch (_e) { existing = []; }
  }
  // Questions already written for the user's other jobs: this job's set must
  // not repeat them (two data jobs used to get near-identical sets).
  let otherJobs = [];
  try { otherJobs = await getOtherJobPrompts(user.id, jobId, 30); } catch (_e) { otherJobs = []; }
  const userMsg = buildQuestionsUserMessage({
    jobTitle: body.jobTitle || body.targetRole,
    seniority: body.seniority || analysis.seniority,
    jobDescription,
    technologies: analysis.technologies,
    coreSkills: analysis.coreSkills,
    missingSkills: gapResult && gapResult.missingSkills,
    missingKeywords: gapResult && gapResult.missingKeywords,
    missingExperience: gapResult && gapResult.missingExperience,
    avoid: existing.map((q) => q && q.prompt).filter(Boolean),
    otherJobs,
    company: body.company || analysis.company,
  });

  // One retry when the model returns an incomplete set (and there's time left
  // in the 60 s function budget).
  if (!await signedAiBudget.enforce(res, user.id, 2)) return;
  const started = Date.now();
  let result = null;
  let lastErr = null;
  for (let attempt = 0; attempt < 2 && !result; attempt++) {
    if (attempt && Date.now() - started > 15000) break;
    // 10 questions x ~150-word model answers adds roughly 1500-2500 output
    // tokens on top of the questions themselves, so the budget is 7000.
    const out = await callOpenAI(QUESTIONS_SYSTEM_PROMPT, userMsg, 7000, attempt ? 0.4 : 0.6, 'job_questions', user && user.id);
    if (!out.ok) { lastErr = out; if (out.status === 504 || out.status === 429) break; continue; }
    const r = validateQuestions(safeParseModelJson(out.content));
    if (r.ok) result = r;
  }
  if (!result) {
    if (lastErr) { sendModelFailure(res, lastErr); return; }
    send(res, 502, { error: 'Could not generate a full question set. Please try again.' });
    return;
  }

  let questions = result.questions;
  if (more && existing.length) {
    const key = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const seen = new Set(existing.map((q) => key(q.prompt)));
    const fresh = questions.filter((q) => !seen.has(key(q.prompt)));
    questions = existing.map((q) => ({ category: q.category, difficulty: q.difficulty, prompt: q.prompt, model_answer: q.model_answer, signals: q.signals, area: q.area }))
      .concat(fresh).slice(0, 60);
  }

  let saved = 0;
  if (owned) {
    saved = await saveQuestions(user.id, jobId, questions);
    // Generating a question set means prep is underway: reflect that on the
    // My Jobs card (best-effort sync; the authoritative data stays in questions/
    // practice_sessions/progress_metrics).
    if (saved) {
      try { await touchJobStats(user.id, jobId, { prepProgress: 50 }); } catch (_e) { /* best-effort */ }
    }
  }
  result = { ...result, questions };
  send(res, 200, { ok: true, action: 'generate_questions', questions: result.questions, counts: result.counts, job_id: jobId || null, saved: saved });
}

/**
 * generate_model_answers — backfill a sample model answer for each saved
 * question of an owned job that lacks one. The questions themselves are
 * never rewritten: the saved set is loaded, answers are matched to it by
 * exact prompt (validateModelAnswers), and the FULL existing objects are
 * re-saved with saveQuestions (DELETE + POST of the whole set). Practice
 * rows live in practice_sessions, keyed by contentSlug, and are untouched.
 */
async function handleGenerateModelAnswers(body, res, user) {
  const jobId = body.job_id || body.jobId;
  if (!jobId) { send(res, 400, { error: 'A saved job is required to generate model answers.' }); return; }
  if (!(await ownsJob(user.id, jobId))) { send(res, 404, { error: 'Job not found.' }); return; }
  const jobDescription = String(body.jobDescription || '');
  if (jobDescription.trim().length < 30) { send(res, 400, { error: 'A job description is required to generate model answers.' }); return; }

  let existing = [];
  try { existing = await getQuestions(user.id, jobId); } catch (_e) { existing = []; }
  if (!existing.length) { send(res, 400, { error: 'This job has no saved questions yet.' }); return; }
  // Only questions without a saved answer go to the model; the rest keep
  // exactly what they have.
  const missing = existing.filter((q) => !(q.model_answer && String(q.model_answer).trim()));
  if (!missing.length) {
    send(res, 200, { ok: true, action: 'generate_model_answers', questions: existing, saved: existing.length });
    return;
  }

  if (!await signedAiBudget.enforce(res, user.id)) return;
  const out = await callOpenAI(
    MODEL_ANSWERS_SYSTEM_PROMPT,
    buildModelAnswersUserMessage({
      jobTitle: body.jobTitle || body.targetRole,
      jobDescription,
      company: body.company,
      questions: missing,
    }),
    // One short answer per question: ~150 words each, 10 questions max.
    5000, 0.3, 'job_model_answers', user && user.id
  );
  if (!out.ok) { sendModelFailure(res, out); return; }
  const v = validateModelAnswers(safeParseModelJson(out.content), missing);
  if (!v.ok) { send(res, 502, { error: 'Could not write model answers this time. Please try again.' }); return; }

  const byPrompt = new Map(v.answers.map((a) => [a.prompt, a.model_answer]));
  const updated = existing.map((q) => ({
    category: q.category,
    difficulty: q.difficulty,
    prompt: q.prompt,
    model_answer: byPrompt.get(q.prompt) || q.model_answer,
    signals: q.signals,
    area: q.area,
  }));
  const saved = await saveQuestions(user.id, jobId, updated);
  if (!saved) { send(res, 502, { error: 'The answers could not be saved. Please try again.' }); return; }
  send(res, 200, { ok: true, action: 'generate_model_answers', questions: updated, saved });
}

/** import_job_url — no LLM call, so it works without OPENAI_API_KEY. */
async function handleImportJobUrl(req, res, body) {
  if (!rateLimit.enforce(req, res, { scope: 'job_import', perIp: 20 })) return;
  const out = await importJobUrl(body.url);
  send(res, out.status, out.body);
}

module.exports = async function handler(req, res) {
  // /api/premium/tailor and /api/premium/appkit are rewritten here
  // (vercel.json) to stay within the serverless function limit; each is a
  // separate handler.
  const urlOp = typeof (req && req.url) === 'string' ? (/[?&]op=(tailor|appkit)(&|$)/.exec(req.url) || [])[1] || '' : '';
  const op = (req && req.query && req.query.op) || urlOp;
  if (op === 'tailor') return require('./_lib/handlers/tailor')(req, res);
  if (op === 'appkit') return require('./_lib/handlers/appKit')(req, res);
  setCors(res, req.headers && req.headers.origin);
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') { send(res, 405, { error: 'Method not allowed.' }); return; }
  // Burst/abuse guard (best-effort, per instance): 60/min per IP here, then
  // 20/min per user once identity is known.
  if (!rateLimit.enforce(req, res, { scope: 'ai' })) return;

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (_) { body = null; } }

  // Link import does not use the AI provider, so it is dispatched before the
  // OPENAI_API_KEY check. Sign-in is optional.
  if (body && typeof body === 'object' && String(body.action || '').toLowerCase() === 'import_job_url') {
    await handleImportJobUrl(req, res, body);
    return;
  }

  if (!process.env.OPENAI_API_KEY) {
    send(res, 503, { demo: true, error: 'AI is not configured on this deployment.' });
    return;
  }

  if (!body || typeof body !== 'object') { send(res, 400, { error: 'Invalid request body.' }); return; }

  const action = String(body.action || '').toLowerCase();

  // analyze_jd requires a (free) account: every analysis counts toward the
  // monthly `analyses` quota. The app keeps the pasted JD across sign-in and
  // re-runs it; the sample walkthrough (/example) stays public and offline.
  // The others require identity so results can be attributed/persisted.
  if (action === 'analyze_jd') {
    const user = bearerToken(req) ? await getUser(req) : null;
    if (!user) {
      // A free preview before sign-in: a few per network per day and a daily
      // total (migration 0026). Anything unsure (no migration, no address,
      // storage down) falls back to asking for sign-in, so the cost stays bounded.
      if (!rateLimit.enforce(req, res, { scope: 'ai', perIp: 6 })) return;
      if (!(await takeAnonPreview(req))) {
        send(res, 401, { error: 'Sign in to analyze a job. It\'s free.', signin: true }); return;
      }
      await handleAnalyzeJd(body, res, null, { preview: true });
      return;
    }
    if (!rateLimit.enforce(req, res, { scope: 'ai', userId: user.id })) return;
    await handleAnalyzeJd(body, res, user);
    return;
  }

  if (action === 'gap_analysis' || action === 'generate_questions' || action === 'generate_model_answers') {
    const user = await getUser(req);
    if (!user) { send(res, 401, { error: 'Sign in to use this feature.' }); return; }
    if (!rateLimit.enforce(req, res, { scope: 'ai', userId: user.id })) return;
    if (action === 'gap_analysis') { await handleGapAnalysis(body, res, user); return; }
    if (action === 'generate_model_answers') { await handleGenerateModelAnswers(body, res, user); return; }
    await handleGenerateQuestions(body, res, user);
    return;
  }

  if (action === 'topic_questions') {
    const user = await getUser(req);
    if (!user) { send(res, 401, { error: 'Sign in to get AI questions. It\'s free.', signin: true }); return; }
    if (!rateLimit.enforce(req, res, { scope: 'ai', userId: user.id })) return;
    await handleTopicQuestions(body, res, user);
    return;
  }

  if (action === 'copilot') {
    const user = await getUser(req);
    if (!user) { send(res, 401, { error: 'Sign in to use the AI Interview Coach.' }); return; }
    if (!rateLimit.enforce(req, res, { scope: 'ai', userId: user.id })) return;
    await handleCopilot(body, res, user);
    return;
  }

  send(res, 400, { error: 'Unknown action.' });
};

/**
 * copilot — AI Interview Coach (api/_lib/copilot.js). Counts against
 * the existing ai_grading allowance (AI coaching); no new quota is invented.
 * The resume and stories are sent by the client for this call only and are
 * never stored or logged here.
 */
async function handleCopilot(body, res, user) {
  const question = String(body.question || '').trim();
  if (question.length < 8) { send(res, 400, { error: 'Type the interview question first.' }); return; }
  const q = await checkQuota(user.id, 'ai_grading');
  if (!q.ok) { send(res, 403, quotaError(q, 'ai_grading')); return; }
  const input = {
    mode: String(body.mode || 'answer'),
    question: question.slice(0, 800),
    jobTitle: String(body.jobTitle || '').slice(0, 200),
    requirements: Array.isArray(body.requirements) ? body.requirements.filter((x) => typeof x === 'string').slice(0, 15) : [],
    gaps: Array.isArray(body.gaps) ? body.gaps.filter((x) => typeof x === 'string').slice(0, 10) : [],
    resume: String(body.resume || '').slice(0, 8000),
    stories: Array.isArray(body.stories) ? body.stories.filter((x) => typeof x === 'string').map((x) => x.slice(0, 1200)).slice(0, 8) : [],
    draft: String(body.draft || '').slice(0, 2500),
    reference: String(body.reference || '').slice(0, 2000),
    refine: COPILOT.REFINES[body.refine] ? body.refine : '',
    previous: String(body.previous || '').slice(0, 2500),
    thread: body.thread && typeof body.thread === 'object'
      ? { question: String(body.thread.question || '').slice(0, 400), answer: String(body.thread.answer || '').slice(0, 1200) }
      : null,
  };
  if (!await signedAiBudget.enforce(res, user.id, 2)) return;
  const out = await callOpenAI(COPILOT.SYSTEM_PROMPT, COPILOT.buildUserMessage(input), 3200, 0.4, 'coach', user && user.id);
  if (!out.ok) { sendModelFailure(res, out); return; }
  let v = COPILOT.validateCopilot(safeParseModelJson(out.content), input);
  // One rewrite when the answer broke a rule we can check in code: a system question without its
  // intro or diagram, or filler words ("seamless", "robust", "operational efficiency"...).
  if (v.ok && !input.refine) {
    const missing = COPILOT.systemStoryOf(input.question) && !input.reference ? [!v.result.concept && '"concept" intro', !v.result.diagram && '"diagram" (a flow of the reference architecture, or a tradeoff)'].filter(Boolean) : [];
    const filler = COPILOT.fillerIn(v.result);
    if (missing.length || filler.length) {
      const note = '\n\nYour last answer must be fixed: ' + [
        missing.length ? 'it was missing the ' + missing.join(' and ') + ' (question_type "technical")' : '',
        filler.length ? 'it used filler (' + filler.join(', ') + '); say the concrete tool, step or fact instead' : '',
      ].filter(Boolean).join('; ') + '. Return the full JSON again, with no invented experience.';
      const again = await callOpenAI(COPILOT.SYSTEM_PROMPT, COPILOT.buildUserMessage(input) + note, 3200, 0.2, 'coach', user && user.id);
      if (again.ok) {
        const v2 = COPILOT.validateCopilot(safeParseModelJson(again.content), input);
        const better = v2.ok && (COPILOT.fillerIn(v2.result).length < filler.length || (missing.length && (v2.result.diagram || v2.result.concept)));
        if (better) v = v2;
      }
    }
  }
  if (!v.ok) { send(res, 502, { error: 'The AI Interview Coach could not build an answer this time. Please try again.' }); return; }
  await recordUse(user.id, 'ai_grading');
  send(res, 200, { ok: true, action: 'copilot', result: v.result });
}

/**
 * topic_questions — 5 fresh questions with model answers on one bank topic
 * (api/_lib/topicQuestions.js). Not metered, like generate_questions; the
 * cost is logged per call as feature "topic_questions" (admin AI costs).
 */
async function handleTopicQuestions(body, res, user) {
  const r = TOPIC_Q.readInput(body);
  if (!r.ok) { send(res, 400, { error: r.error }); return; }
  if (!await signedAiBudget.enforce(res, user.id)) return;
  const out = await callOpenAI(TOPIC_Q.SYSTEM_PROMPT, TOPIC_Q.buildUserMessage(r.input), 2600, 0.7, 'topic_questions', user && user.id);
  if (!out.ok) { sendModelFailure(res, out); return; }
  const v = TOPIC_Q.validate(safeParseModelJson(out.content), r.input);
  if (!v.ok) { send(res, 502, { error: 'Couldn’t write questions this time. Please try again.' }); return; }
  send(res, 200, { ok: true, action: 'topic_questions', topic: r.input.topic, questions: v.questions });
}
