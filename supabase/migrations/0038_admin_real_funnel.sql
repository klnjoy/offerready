-- OfferReady — admin: funnel and Top pages count real people (Dec 4).
-- 0037 split places into real people and quick visits; the funnel and Top
-- pages still counted every browser, so scripts that start with a fresh
-- browser each time inflated them.
--   admin_funnel3 = admin_funnel2 (0025) over real people only, plus 'quick':
--     browsers with one page view and nothing else.
--   admin_pages3  = Top pages from real people, quick visits apart.
-- Also fixes a regression: 0034 redefined admin_metrics2 without the 0024
-- rule, so visitors an admin hid ("Don't count these") were counted again in
-- people, events, daily numbers and pages. admin_metrics2 is restored here,
-- and admin_monthly gets the same rule.
-- Needs 0024 and 0034. Nothing new is stored or deleted. Only the service
-- role can run these. The API falls back to the older functions until this
-- is run. Idempotent: safe to re-run.

create or replace function public.admin_funnel3(p_since timestamptz, p_exclude text[] default '{}')
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with team as (
    select id from auth.users where lower(email) = any(coalesce(p_exclude, '{}'))
  ),
  team_anon as (
    select distinct anon_id from product_events
    where anon_id is not null
      and (user_id in (select id from team)
           or left(anon_id, 8) in (select id from public.admin_hidden_visitors))
  ),
  -- Real people (the 0037 rule): opened a second page in the period, did
  -- anything besides viewing or scrolling there, or has ever signed in.
  real as (
    select anon_id from product_events
    where created_at >= p_since and anon_id is not null
    group by anon_id
    having count(*) filter (where event = 'page_view') >= 2
        or count(*) filter (where event not in ('page_view', 'landed', 'scrolled')) >= 1
    union
    select anon_id from product_events where anon_id is not null and user_id is not null
  ),
  pe as (
    select anon_id, user_id, event, route, created_at,
           anon_id in (select anon_id from real) as human
    from product_events
    where created_at >= p_since
      and anon_id is not null
      and anon_id not in (select anon_id from team_anon)
      and (user_id is null or user_id not in (select id from team))
  ),
  b as (
    select anon_id,
      bool_or(event = 'page_view') as visited,
      bool_or(event = 'page_view' and route = '/analyze') as opened_add,
      bool_or(event = 'analyze_submitted') as submitted,
      bool_or(event = 'signin_gate_shown') as asked_sign_in,
      bool_or(event = 'signed_in') as signed_in,
      bool_or(event = 'analysis_shown') as saw_analysis,
      bool_or(event = 'job_added') as saved_job,
      bool_or(event in ('question_practised', 'session_started', 'answer_spoken', 'mock_started', 'ai_check_done')) as practised,
      count(distinct date_trunc('day', created_at)) as days
    from pe
    where human
    group by anon_id
  )
  select jsonb_build_object(
    'visited',       count(*) filter (where visited),
    'opened_add',    count(*) filter (where opened_add),
    'submitted',     count(*) filter (where submitted),
    'asked_sign_in', count(*) filter (where asked_sign_in),
    'signed_in',     count(*) filter (where signed_in),
    'saw_analysis',  count(*) filter (where saw_analysis),
    'saved_job',     count(*) filter (where saved_job),
    'practised',     count(*) filter (where practised),
    'came_back',     count(*) filter (where days >= 2),
    'quick',         (select count(distinct anon_id) from pe where not human and event = 'page_view')
  ) from b;
$$;

revoke all on function public.admin_funnel3(timestamptz, text[]) from public, anon, authenticated;
grant execute on function public.admin_funnel3(timestamptz, text[]) to service_role;

create or replace function public.admin_pages3(p_since timestamptz, p_exclude text[] default '{}')
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with team as (
    select id from auth.users where lower(email) = any(coalesce(p_exclude, '{}'))
  ),
  team_anon as (
    select distinct anon_id from product_events
    where anon_id is not null
      and (user_id in (select id from team)
           or left(anon_id, 8) in (select id from public.admin_hidden_visitors))
  ),
  -- Real people (the 0037 rule): opened a second page in the period, did
  -- anything besides viewing or scrolling there, or has ever signed in.
  real as (
    select anon_id from product_events
    where created_at >= p_since and anon_id is not null
    group by anon_id
    having count(*) filter (where event = 'page_view') >= 2
        or count(*) filter (where event not in ('page_view', 'landed', 'scrolled')) >= 1
    union
    select anon_id from product_events where anon_id is not null and user_id is not null
  ),
  pe as (
    select anon_id, user_id, event, route, created_at,
           anon_id in (select anon_id from real) as human
    from product_events
    where created_at >= p_since
      and anon_id is not null
      and anon_id not in (select anon_id from team_anon)
      and (user_id is null or user_id not in (select id from team))
  )
  select jsonb_build_object(
    'pages', coalesce((
      select jsonb_agg(jsonb_build_object('route', route, 'views', views, 'people', people, 'quick', quick)
                       order by people desc, views desc, quick desc)
      from (
        select
          coalesce(route, '?') as route,
          count(*) filter (where human) as views,
          count(distinct coalesce(user_id::text, anon_id)) filter (where human) as people,
          count(distinct anon_id) filter (where not human) as quick
        from pe
        where event = 'page_view'
        group by 1
        order by 3 desc, 2 desc, 4 desc
        limit 25
      ) x
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.admin_pages3(timestamptz, text[]) from public, anon, authenticated;
grant execute on function public.admin_pages3(timestamptz, text[]) to service_role;

-- 0034's admin_metrics2, with hidden visitors left out again.
create or replace function public.admin_metrics2(p_since timestamptz, p_exclude text[] default '{}')
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with team as (
    select id from auth.users where lower(email) = any(coalesce(p_exclude, '{}'))
  ),
  team_anon as (
    select distinct anon_id from product_events
    where anon_id is not null
      and (user_id in (select id from team)
           or left(anon_id, 8) in (select id from public.admin_hidden_visitors))
  ),
  pe as (
    select * from product_events
    where created_at >= p_since
      and (user_id is null or user_id not in (select id from team))
      and (anon_id is null or anon_id not in (select anon_id from team_anon))
  ),
  au as (select * from auth.users where id not in (select id from team)),
  fb as (
    select * from feedback
    where created_at >= p_since and (user_id is null or user_id not in (select id from team))
  )
  select jsonb_build_object(
    'people', (select count(distinct coalesce(user_id::text, anon_id)) from pe),
    'signed_in_people', (select count(*) from au where au.last_sign_in_at >= p_since or exists (select 1 from pe where pe.user_id = au.id)),
    'new_users', (select count(*) from au where created_at >= p_since),
    'total_users', (select count(*) from au),
    'excluded_accounts', (select count(*) from team),
    'daily', coalesce((select jsonb_agg(d order by d->>'day') from (
        select jsonb_build_object('day', to_char(date_trunc('day', created_at), 'YYYY-MM-DD'),
          'people', count(distinct coalesce(user_id::text, anon_id)), 'events', count(*)) as d
        from pe group by date_trunc('day', created_at)) x), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(e order by (e->>'count')::bigint desc) from (
        select jsonb_build_object('event', event, 'count', count(*), 'people', count(distinct coalesce(user_id::text, anon_id))) as e
        from pe group by event) x), '[]'::jsonb),
    'pages', coalesce((select jsonb_agg(p order by (p->>'views')::bigint desc) from (
        select jsonb_build_object('route', coalesce(route, '?'), 'views', count(*), 'people', count(distinct coalesce(user_id::text, anon_id))) as p
        from pe where event = 'page_view' group by route order by count(*) desc limit 25) x), '[]'::jsonb),
    'usage', coalesce((select jsonb_agg(u order by (u->>'uses')::bigint desc) from (
        select jsonb_build_object('feature', feature, 'uses', count(*), 'users', count(distinct user_id)) as u
        from usage_events where created_at >= p_since and (user_id is null or user_id not in (select id from team))
        group by feature) x), '[]'::jsonb),
    'passes', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'sold', n)) from (
        select kind, count(*) as n from passes
        where created_at >= p_since and (user_id is null or user_id not in (select id from team))
        group by kind) x), '[]'::jsonb),
    'feedback_count', (select count(*) from fb),
    'feedback_avg', (select round(avg(rating)::numeric, 2) from fb where rating is not null),
    'feedback', coalesce((select jsonb_agg(f order by f->>'at' desc) from (
        select jsonb_build_object('at', created_at, 'rating', rating, 'message', left(message, 600), 'route', route, 'signed_in', user_id is not null, 'contact_ok', contact_ok) as f
        from fb order by created_at desc limit 40) x), '[]'::jsonb)
  );
$$;

revoke all on function public.admin_metrics2(timestamptz, text[]) from public, anon, authenticated;
grant execute on function public.admin_metrics2(timestamptz, text[]) to service_role;

-- 0034's admin_monthly, with hidden visitors left out (unless the team is included).
create or replace function public.admin_monthly(p_months int default 12, p_exclude text[] default '{}')
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with params as (
    select date_trunc('month', now() at time zone 'utc') - make_interval(months => greatest(1, least(coalesce(p_months, 12), 24)) - 1) as since_m
  ),
  since as (select (since_m at time zone 'utc') as ts from params),
  team as (
    select id from auth.users where lower(email) = any(coalesce(p_exclude, '{}'))
  ),
  team_anon as (
    select distinct anon_id from product_events
    where anon_id is not null
      and (user_id in (select id from team)
           or (cardinality(coalesce(p_exclude, '{}')) > 0
               and left(anon_id, 8) in (select id from public.admin_hidden_visitors)))
  ),
  months as (
    select to_char(m, 'YYYY-MM') as month
    from generate_series((select since_m from params), date_trunc('month', now() at time zone 'utc'), interval '1 month') as m
  ),
  ai as (
    select to_char(created_at at time zone 'utc', 'YYYY-MM') as month, c.*
    from ai_calls c
    where created_at >= (select ts from since) and (user_id is null or user_id not in (select id from team))
  ),
  pe as (
    select to_char(created_at at time zone 'utc', 'YYYY-MM') as month, e.*
    from product_events e
    where created_at >= (select ts from since)
      and (user_id is null or user_id not in (select id from team))
      and (anon_id is null or anon_id not in (select anon_id from team_anon))
  ),
  ue as (
    select to_char(created_at at time zone 'utc', 'YYYY-MM') as month, u.*
    from usage_events u
    where created_at >= (select ts from since) and user_id not in (select id from team)
  ),
  ps as (
    select to_char(created_at at time zone 'utc', 'YYYY-MM') as month, p.*
    from passes p
    where created_at >= (select ts from since) and user_id not in (select id from team)
  ),
  fb as (
    select to_char(created_at at time zone 'utc', 'YYYY-MM') as month, f.*
    from feedback f
    where created_at >= (select ts from since) and (user_id is null or user_id not in (select id from team))
  ),
  au as (
    select to_char(created_at at time zone 'utc', 'YYYY-MM') as month
    from auth.users
    where created_at >= (select ts from since) and id not in (select id from team)
  )
  select coalesce(jsonb_agg(row order by row->>'month' desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'month', m.month,
      'ai_cost_usd', (select round(coalesce(sum(cost_usd), 0), 4) from ai where ai.month = m.month),
      'ai_calls', (select count(*) from ai where ai.month = m.month),
      'ai_failed', (select count(*) from ai where ai.month = m.month and not ok),
      'ai_users', (select count(distinct user_id) + coalesce(max(case when user_id is null then 1 else 0 end), 0) from ai where ai.month = m.month),
      'input_tokens', (select coalesce(sum(input_tokens), 0) from ai where ai.month = m.month),
      'cached_tokens', (select coalesce(sum(cached_tokens), 0) from ai where ai.month = m.month),
      'output_tokens', (select coalesce(sum(output_tokens), 0) from ai where ai.month = m.month),
      'ai_features', coalesce((select jsonb_agg(f order by (f->>'cost_usd')::numeric desc) from (
          select jsonb_build_object('feature', feature, 'calls', count(*), 'users', count(distinct user_id) + max(case when user_id is null then 1 else 0 end),
            'cost_usd', round(coalesce(sum(cost_usd), 0), 4), 'failed', count(*) filter (where not ok)) as f
          from ai where ai.month = m.month group by feature) x), '[]'::jsonb),
      'people', (select count(distinct coalesce(user_id::text, anon_id)) from pe where pe.month = m.month),
      'signed_in_people', (select count(*) from (
          select user_id from pe where pe.month = m.month and user_id is not null
          union
          select id from auth.users where id not in (select id from team)
            and to_char(last_sign_in_at at time zone 'utc', 'YYYY-MM') = m.month
        ) s),
      'new_users', (select count(*) from au where au.month = m.month),
      'page_views', (select count(*) from pe where pe.month = m.month and event = 'page_view'),
      'events', coalesce((select jsonb_object_agg(event, n) from (
          select event, count(*) as n from pe where pe.month = m.month and event <> 'page_view' group by event) x), '{}'::jsonb),
      'usage', coalesce((select jsonb_object_agg(feature, n) from (
          select feature, count(*) as n from ue where ue.month = m.month group by feature) x), '{}'::jsonb),
      'passes', coalesce((select jsonb_object_agg(kind, n) from (
          select kind, count(*) as n from ps where ps.month = m.month group by kind) x), '{}'::jsonb),
      'feedback_count', (select count(*) from fb where fb.month = m.month),
      'feedback_avg', (select round(avg(rating)::numeric, 2) from fb where fb.month = m.month and rating is not null)
    ) as row
    from months m
  ) r;
$$;

revoke all on function public.admin_monthly(int, text[]) from public, anon, authenticated;
grant execute on function public.admin_monthly(int, text[]) to service_role;
