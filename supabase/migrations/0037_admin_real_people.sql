-- OfferReady — admin: count real people, not quick visits (Dec 1).
-- admin_plans_geo3 = admin_plans_geo2 (0024) with each place split into
--   people: browsers that did something a person does (a second page, any
--           click or practice event, 'engaged', or ever signed in), and
--   quick:  one page view and nothing else — usually a script or a link
--           previewer that starts with a fresh browser every time.
-- Nothing new is stored: the same events, country and region codes as before.
-- The API falls back to admin_plans_geo2 until this is run.

create or replace function public.admin_plans_geo3(p_since timestamptz, p_exclude text[] default '{}')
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
  u as (
    select
      au.id,
      au.created_at,
      (select p.kind from passes p
         where p.user_id = au.id and p.starts_at <= now() and p.expires_at > now()
         order by p.expires_at desc limit 1) as live_pass,
      exists (select 1 from user_access_passes a where a.user_id = au.id and a.expires_at > now()) as access_pass,
      exists (select 1 from passes p where p.user_id = au.id) as ever_pass,
      exists (select 1 from entitlements e
                where e.user_id = au.id and e.status = 'active'
                  and (e.expires_at is null or e.expires_at > now())) as subscribed,
      coalesce((select sum(c.delta) from credit_ledger c where c.user_id = au.id), 0) as credits
    from auth.users au
    where au.id not in (select id from team)
  ),
  b as (
    select
      case
        when live_pass is not null then 'pass:' || live_pass
        when access_pass then 'access_pass'
        when subscribed then 'subscription'
        when created_at > now() - interval '7 days' then 'trial'
        when ever_pass then 'free_after_pass'
        else 'free'
      end as plan,
      credits > 0 as has_credits
    from u
  ),
  -- Browsers that did something a person does in the period: opened a
  -- second page, or any event other than the page view itself or scrolling
  -- (a screenshot script scrolls too): a click, practice, sign-in, or
  -- 'engaged' = touched, clicked or typed and stayed 10s. One page view and
  -- nothing else is a quick visit: usually a script or link previewer.
  active as (
    select anon_id from product_events
    where created_at >= p_since and anon_id is not null
    group by anon_id
    having count(*) filter (where event = 'page_view') >= 2
        or count(*) filter (where event not in ('page_view', 'landed', 'scrolled')) >= 1
  ),
  -- Page views in the period with their place and day (UTC), team left out.
  gpe as (
    select
      coalesce(nullif(pe.props->>'country', ''), '?') as country,
      coalesce(pe.props->>'region', '') as region,
      coalesce(pe.user_id::text, pe.anon_id) as who,
      pe.anon_id,
      pe.user_id is null
        and not exists (select 1 from product_events s where s.anon_id = pe.anon_id and s.user_id is not null) as never_signed_in,
      to_char(date_trunc('day', pe.created_at), 'YYYY-MM-DD') as day,
      (pe.user_id is not null
        or exists (select 1 from product_events s where s.anon_id = pe.anon_id and s.user_id is not null)
        or pe.anon_id in (select anon_id from active)) as human
    from product_events pe
    where pe.created_at >= p_since and pe.event = 'page_view'
      and (pe.user_id is null or pe.user_id not in (select id from team))
      and (pe.anon_id is null or pe.anon_id not in (select anon_id from team_anon))
  )
  select jsonb_build_object(
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object('plan', plan, 'users', n, 'with_credits', c) order by n desc)
      from (select plan, count(*) as n, count(*) filter (where has_credits) as c from b group by plan) x
    ), '[]'::jsonb),
    'geo', coalesce((
      select jsonb_agg(jsonb_build_object('country', country, 'region', region, 'people', people, 'visitors', visitors,
                                          'quick', quick, 'last_seen', last_seen, 'days', days) order by people desc, quick desc)
      from (
        select
          g.country, g.region,
          count(distinct g.who) filter (where g.human) as people,
          count(distinct g.anon_id) filter (where g.never_signed_in and g.human) as visitors,
          count(distinct g.who) filter (where not g.human) as quick,
          max(g.day) filter (where g.human) as last_seen,
          (select jsonb_agg(jsonb_build_object('day', d, 'people', c) order by d desc)
             from (select g2.day as d, count(distinct g2.who) as c from gpe g2
                   where g2.country = g.country and g2.region = g.region and g2.human group by g2.day) z) as days
        from gpe g
        group by g.country, g.region
        order by 3 desc, 5 desc
        limit 80
      ) x
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.admin_plans_geo3(timestamptz, text[]) from public, anon, authenticated;
grant execute on function public.admin_plans_geo3(timestamptz, text[]) to service_role;
