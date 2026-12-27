-- Run ONLY on an empty isolated QA database after 0047, never production.
-- The harness must explicitly set the custom session flag to yes.
begin;
do $$
begin
  if current_setting('offerready.qa_isolated', true) is distinct from 'yes'
    or exists (select 1 from public.ai_help_daily_limits) then
    raise exception 'isolated QA database required';
  end if;
  if has_table_privilege('anon','public.ai_help_daily_limits','SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('authenticated','public.ai_help_daily_limits','SELECT,INSERT,UPDATE,DELETE') then
    raise exception 'client can reach budget store';
  end if;
  if has_function_privilege('anon','public.take_ai_help(text,integer,integer)','EXECUTE')
     or has_function_privilege('authenticated','public.take_ai_help(text,integer,integer)','EXECUTE')
     or not has_function_privilege('service_role','public.take_ai_help(text,integer,integer)','EXECUTE') then
    raise exception 'unexpected client RPC permission';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.ai_help_daily_limits'::regclass) then
    raise exception 'missing RLS';
  end if;
end $$;
insert into public.ai_help_daily_limits(utc_day,bucket,used)
values ((clock_timestamp() at time zone 'UTC')::date-8,'all',1);

set local role service_role;
do $$
begin
  if public.take_ai_help('all',2,3) or public.take_ai_help(repeat('a',64),0,3)
     or public.take_ai_help(repeat('a',64),2,10001)
     or public.take_ai_help(null,2,3) then raise exception 'invalid input accepted'; end if;
  if not public.take_ai_help(repeat('a',64),2,3) then raise exception 'first request denied'; end if;
  if not public.take_ai_help(repeat('a',64),2,3) then raise exception 'second request denied'; end if;
  if public.take_ai_help(repeat('a',64),2,3) then raise exception 'per-network cap bypass'; end if;
  if not public.take_ai_help(repeat('b',64),2,3) then raise exception 'independent network denied'; end if;
  if public.take_ai_help(repeat('c',64),2,3) then raise exception 'global cap bypass'; end if;
  if public.take_ai_help(repeat('b',64),2,2) then raise exception 'lowered cap not honored'; end if;
end $$;

reset role;
do $$
begin
  if (select count(*) from public.ai_help_daily_limits) <> 3
     or (select used from public.ai_help_daily_limits where bucket='all') <> 3
     or (select used from public.ai_help_daily_limits where bucket=repeat('a',64)) <> 2
     or (select used from public.ai_help_daily_limits where bucket=repeat('b',64)) <> 1
     then raise exception 'unexpected counter or retention state'; end if;
end $$;
rollback;
