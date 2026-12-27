-- Public OfferReady Help: service-role-only, atomic UTC-day reservations.
-- Do not apply this to Employer Assessments or use it for Candidate plan quotas.
-- Roll out before deploying the guarded API. No prompt, answer, raw address,
-- user or account identifier is stored. Counters keep eight UTC dates at most.
begin;

create table if not exists public.ai_help_daily_limits (
  utc_day date not null,
  bucket text not null check (bucket = 'all' or bucket ~ '^[0-9a-f]{64}$'),
  used integer not null default 0 check (used between 0 and 10000),
  primary key (utc_day, bucket)
);
alter table public.ai_help_daily_limits enable row level security;
revoke all on table public.ai_help_daily_limits from public, anon, authenticated;

create or replace function public.take_ai_help(p_network_key text, p_per_key integer, p_per_day integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (clock_timestamp() at time zone 'UTC')::date;
  used_all integer;
  used_key integer;
begin
  if p_network_key is null or p_network_key !~ '^[0-9a-f]{64}$'
     or p_per_key is null or p_per_key < 1 or p_per_key > 10000
     or p_per_day is null or p_per_day < 1 or p_per_day > 10000 then
    return false;
  end if;

  -- The aggregate row exists even for the very first request of a day.
  -- Lock it before reading or changing either counter. Concurrent serverless
  -- instances serialize here; no count-then-write window across requests.
  insert into public.ai_help_daily_limits (utc_day,bucket,used)
  values (today,'all',0) on conflict (utc_day,bucket) do nothing;
  select used into used_all from public.ai_help_daily_limits
    where utc_day=today and bucket='all' for update;
  if used_all >= p_per_day then return false; end if;

  select coalesce(max(used),0) into used_key from public.ai_help_daily_limits
    where utc_day=today and bucket=p_network_key;
  if used_key >= p_per_key then return false; end if;

  insert into public.ai_help_daily_limits (utc_day,bucket,used)
    values (today,p_network_key,1)
    on conflict (utc_day,bucket) do update set used=public.ai_help_daily_limits.used+1;
  update public.ai_help_daily_limits set used=used+1
    where utc_day=today and bucket='all';
  delete from public.ai_help_daily_limits where utc_day < today - 7;
  return true;
end;
$$;

revoke execute on function public.take_ai_help(text,integer,integer) from public, anon, authenticated;
grant execute on function public.take_ai_help(text,integer,integer) to service_role;

commit;
