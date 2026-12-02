-- OfferReady — Fix B2c: readiness counts DISTINCT questions, not session rows
-- =============================================================================
-- ADDITIVE ONLY. Replaces public.complete_practice() (first defined in
-- migration 0006) with a version that counts DISTINCT practiced questions
-- instead of every completed session row. Migration 0006 is NEVER edited;
-- this file re-defines the function with CREATE OR REPLACE, so it wins
-- because it runs last.
--
-- What was wrong (audit Dec 1, 2026): the 0006 function computed
--   v_count = count(*) and v_avg = avg(score) over ALL completed rows,
--   so re-answering one question added a second "question practiced", and
--   a Defend drill completion (a practice_sessions row with a scenario slug)
--   or a voice mock inflated "Questions practiced" too. The JS mirror
--   computeReadiness() in api/_lib/readiness.js had the same row-counting
--   bug and is fixed alongside this migration; keep the two in lock-step.
--
-- New rule (same as the JS fix):
--   - A question is a completed, scored session whose content_slug starts
--     with 'question:' (the slug the Questions / Practice Hub clients send).
--   - Repeats collapse to ONE question, scored at the LATEST attempt
--     (DISTINCT ON content_slug, completed_at DESC; id DESC breaks ties).
--   - Drills (scenario slugs), voice mocks ('voice-mock-*') and slug-less
--     legacy rows never count.
--   - v_count = number of distinct questions; v_avg = mean of the latest
--     score per question; completion = least(v_count, 10) * 10.
--
-- Example (the audited AWS job): Q1 answered twice (60 then 90) + Q2 at 28
--   counted as 3 rows / avg 59 before; now 2 distinct questions / avg 59
--   (latest Q1 90 + Q2 28) / completion 20 instead of 30.
--
-- No backfill: stored progress_metrics snapshots are append-only history
-- and keep the values they were written with. The next practice completion
-- (or gap re-run, which recomputes via the JS path) writes a fresh snapshot
-- with the new counting, and readers take the newest snapshot — so stored
-- values correct themselves on next activity, not retroactively.
--
-- Idempotent: safe to re-run (CREATE OR REPLACE + IF NOT EXISTS grants).
-- =============================================================================

create or replace function public.complete_practice(
  p_user_id      uuid,
  p_job_id       uuid,
  p_session_id   text,
  p_category     text,
  p_mode         text,
  p_content_slug text,
  p_score        integer,
  p_completed_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session        public.practice_sessions;
  v_snapshot       public.progress_metrics;
  v_gap            public.gap_analysis;
  v_match          integer := 0;
  v_count          integer := 0;
  v_avg            integer := 0;
  v_completion     integer := 0;
  v_overall        integer := 0;
  v_dedupe         text;
  v_score          integer := greatest(0, least(100, coalesce(p_score, 0)));
  v_completed_at   timestamptz := coalesce(p_completed_at, now());
begin
  -- Ownership re-check (defense in depth; the API already checks, but this
  -- function must not trust its caller blindly).
  if not exists (select 1 from public.jobs j where j.id = p_job_id and j.user_id = p_user_id) then
    raise exception 'job % not owned by user %', p_job_id, p_user_id
      using errcode = '42501';
  end if;

  -- 1) Upsert the practice session (idempotent on user+job+session_id).
  insert into public.practice_sessions
    (user_id, job_id, session_id, content_slug, category, mode, score, completed, completed_at)
  values
    (p_user_id, p_job_id, p_session_id, p_content_slug, p_category, p_mode, v_score, true, v_completed_at)
  on conflict (user_id, job_id, session_id) where session_id is not null
  do update set
    score = excluded.score,
    category = excluded.category,
    mode = excluded.mode,
    content_slug = excluded.content_slug,
    completed = true,
    completed_at = excluded.completed_at
  returning * into v_session;

  -- 2) Compute readiness from server rows (latest gap + the job's DISTINCT
  --    practiced questions). A question is a completed, scored session whose
  --    content_slug starts with 'question:'; repeats collapse to the latest
  --    attempt per slug, and drills / voice mocks / slug-less rows never
  --    count. Mirrors JS computeReadiness() in api/_lib/readiness.js:
  --    overall = round(0.5*match + 0.3*practiceAvg + 0.2*completion),
  --    completion = least(distinctQuestions, 10) * 10, sub-scores nudged by
  --    practiceAvg.
  select * into v_gap
    from public.gap_analysis
   where user_id = p_user_id and job_id = p_job_id
   order by created_at desc limit 1;
  v_match := coalesce(v_gap.match_score, 0);

  select count(*)::int,
         coalesce(round(avg(score))::int, 0)
    into v_count, v_avg
    from (
      select distinct on (content_slug) content_slug, score
        from public.practice_sessions
       where user_id = p_user_id and job_id = p_job_id
         and completed is true and score is not null
         and content_slug like 'question:%'
       order by content_slug, completed_at desc nulls last, id desc
    ) latest;

  v_completion := least(v_count, 10) * 10;
  if v_gap.id is null and v_avg = 0 then
    v_overall := 0;
  else
    v_overall := greatest(0, least(100,
      round(0.5 * v_match + 0.3 * v_avg + 0.2 * v_completion)::int));
  end if;

  -- 3) Upsert the snapshot (idempotent on user+job+dedupe_key).
  v_dedupe := 'practice:' || p_session_id;
  insert into public.progress_metrics
    (user_id, job_id, overall_readiness, technical_score, behavioral_score,
     architecture_score, domain_score, questions_practiced, avg_answer_score,
     detail, source, dedupe_key)
  values
    (p_user_id, p_job_id, v_overall,
     greatest(0, least(100, round(coalesce(case when v_avg > 0 then 0.7 * coalesce(v_gap.technical_score,0)    + 0.3 * v_avg else v_gap.technical_score    end, 0))::int)),
     greatest(0, least(100, round(coalesce(case when v_avg > 0 then 0.7 * coalesce(v_gap.behavioral_score,0)   + 0.3 * v_avg else v_gap.behavioral_score   end, 0))::int)),
     greatest(0, least(100, round(coalesce(case when v_avg > 0 then 0.7 * coalesce(v_gap.architecture_score,0) + 0.3 * v_avg else v_gap.architecture_score end, 0))::int)),
     greatest(0, least(100, round(coalesce(case when v_avg > 0 then 0.7 * coalesce(v_gap.domain_score,0)       + 0.3 * v_avg else v_gap.domain_score       end, 0))::int)),
     v_count, v_avg,
     jsonb_build_object('match_score', v_match, 'practice_count', v_count),
     'practice_session_completed', v_dedupe)
  on conflict (user_id, job_id, dedupe_key) where dedupe_key is not null
  do update set
    overall_readiness = excluded.overall_readiness,
    technical_score = excluded.technical_score,
    behavioral_score = excluded.behavioral_score,
    architecture_score = excluded.architecture_score,
    domain_score = excluded.domain_score,
    questions_practiced = excluded.questions_practiced,
    avg_answer_score = excluded.avg_answer_score,
    detail = excluded.detail,
    recorded_at = now()
  returning * into v_snapshot;

  return jsonb_build_object(
    'session', to_jsonb(v_session),
    'snapshot', to_jsonb(v_snapshot),
    'readiness', jsonb_build_object(
      'overall', v_overall,
      'questionsPracticed', v_count,
      'avgAnswerScore', v_avg
    )
  );
end;
$$;

-- Only the service role (server-side) may execute the RPC. The browser must go
-- through the authenticated /api/jobs/:id endpoint, never call this directly.
revoke all on function public.complete_practice(uuid, uuid, text, text, text, text, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.complete_practice(uuid, uuid, text, text, text, text, integer, timestamptz) to service_role;

-- =============================================================================
-- VERIFICATION (run after applying; expected results in comments)
-- =============================================================================
-- -- a) Repeats collapse to one question, latest score wins; drills excluded.
-- --    Seed (as the job owner, via the API or a test insert):
-- --      question:q1 scored 60, question:q1 scored 90 (later),
-- --      question:q2 scored 28, drill slug 'ai-service-failing' scored 95.
-- --    Then call complete_practice for a new question:q3 session and read
-- --    the returned readiness:
-- -- EXPECT: questionsPracticed = 3 (q1 latest 90, q2 28, q3), NOT 5 rows;
-- --         avgAnswerScore = mean of the latest-per-question scores.
-- --    Equivalently, the counting query alone:
-- -- select count(*) as distinct_questions,
-- --        round(avg(score))::int as latest_avg
-- --   from (select distinct on (content_slug) content_slug, score
-- --           from public.practice_sessions
-- --          where user_id = '<owner>' and job_id = '<job>'
-- --            and completed is true and score is not null
-- --            and content_slug like 'question:%'
-- --          order by content_slug, completed_at desc nulls last, id desc) latest;
-- -- EXPECT: distinct_questions counts each question: slug once; the drill
-- --         row never appears.
-- --
-- -- b) Function is still service-role only:
-- -- select has_function_privilege('authenticated', 'public.complete_practice(uuid,uuid,text,text,text,text,integer,timestamptz)', 'execute') as auth_can_exec;
-- -- EXPECT: f
