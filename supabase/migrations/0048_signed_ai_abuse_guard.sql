-- Candidate Prep backend only. Apply this additive migration BEFORE API rollout.
-- A separate emergency ceiling, not a charge or change to plan/credit limits.
begin;
create table if not exists public.ai_signed_daily_limits (
  utc_day date not null,
  bucket text not null check (bucket = 'all' or bucket ~ '^[0-9a-f]{64}$'),
  used integer not null default 0 check (used between 0 and 10000),
  primary key (utc_day,bucket)
);
alter table public.ai_signed_daily_limits enable row level security;
revoke all on table public.ai_signed_daily_limits from public, anon, authenticated;
grant select, insert, update, delete on table public.ai_signed_daily_limits to service_role;

create or replace function public.take_signed_ai(p_account_key text, p_per_account integer, p_per_day integer, p_units integer)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  today date := (clock_timestamp() at time zone 'UTC')::date;
  used_all integer;
  used_account integer;
begin
  if p_account_key is null or p_account_key !~ '^[0-9a-f]{64}$'
    or p_per_account is null or p_per_account not between 1 and 10000
    or p_per_day is null or p_per_day not between 1 and 10000
    or p_units is null or p_units not between 1 and 2 then
    return false;
  end if;
  -- One aggregate lock orders reservations across accounts and serverless instances.
  insert into public.ai_signed_daily_limits (utc_day,bucket,used)
    values (today,'all',0) on conflict (utc_day,bucket) do nothing;
  select used into used_all from public.ai_signed_daily_limits
    where utc_day=today and bucket='all' for update;
  if used_all + p_units > p_per_day then return false; end if;
  select coalesce(max(used),0) into used_account from public.ai_signed_daily_limits
    where utc_day=today and bucket=p_account_key;
  if used_account + p_units > p_per_account then return false; end if;

  insert into public.ai_signed_daily_limits (utc_day,bucket,used)
    values (today,p_account_key,p_units)
    on conflict (utc_day,bucket) do update set used=public.ai_signed_daily_limits.used+excluded.used;
  update public.ai_signed_daily_limits set used=used+p_units
    where utc_day=today and bucket='all';
  delete from public.ai_signed_daily_limits where utc_day < today - 7;
  return true;
end;
$$;
revoke execute on function public.take_signed_ai(text,integer,integer,integer) from public, anon, authenticated;
grant execute on function public.take_signed_ai(text,integer,integer,integer) to service_role;
commit;
