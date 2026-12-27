// Isolated migration verification. No production connection or provider call.
// PGlite pinned in a separate scratch directory; pass its entry point via
// PGLITE_MODULE (or install @electric-sql/pglite@0.6.2 locally).
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {PGlite}=await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const pg=new PGlite();
const sql=await readFile(new URL('../supabase/migrations/0048_signed_ai_abuse_guard.sql',import.meta.url),'utf8');
const one=async (query,params=[]) => (await pg.query(query,params)).rows[0];
const keyA='a'.repeat(64),keyB='b'.repeat(64);
const take=async (key,a,b,units) => (await one('select public.take_signed_ai($1,$2,$3,$4) as ok',[key,a,b,units])).ok;
try {
  await pg.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await pg.exec(sql);await pg.exec(sql);
  const p=await one(`select
    has_function_privilege('anon','public.take_signed_ai(text,integer,integer,integer)','EXECUTE') anon_rpc,
    has_function_privilege('authenticated','public.take_signed_ai(text,integer,integer,integer)','EXECUTE') member_rpc,
    has_function_privilege('service_role','public.take_signed_ai(text,integer,integer,integer)','EXECUTE') service_rpc,
    has_table_privilege('anon','public.ai_signed_daily_limits','SELECT') anon_read,
    has_table_privilege('authenticated','public.ai_signed_daily_limits','INSERT') member_write,
    has_table_privilege('service_role','public.ai_signed_daily_limits','SELECT,INSERT,UPDATE,DELETE') service_table,
    (select relrowsecurity from pg_class where oid='public.ai_signed_daily_limits'::regclass) rls,
    (select prosecdef from pg_proc where oid='public.take_signed_ai(text,integer,integer,integer)'::regprocedure) definer`);
  assert.deepEqual(p,{anon_rpc:false,member_rpc:false,service_rpc:true,anon_read:false,member_write:false,service_table:true,rls:true,definer:false});
  for(const role of ['anon','authenticated']){
    await pg.exec('set role '+role);
    await assert.rejects(take(keyA,3,5,1),/permission denied/);
    await assert.rejects(pg.query('select * from public.ai_signed_daily_limits'),/permission denied/);
    await pg.exec('reset role');
  }
  await pg.exec('set role service_role');
  assert.equal(await take('raw-account',3,5,1),false);
  assert.equal(await take(keyA,0,5,1),false);
  assert.equal(await take(keyA,3,5,3),false);
  assert.equal(await take(keyA,3,5,2),true);
  assert.equal(await take(keyA,3,5,2),false);
  assert.equal(await take(keyA,3,5,1),true);
  assert.equal(await take(keyB,3,5,2),true);
  assert.equal(await take(keyB,3,5,1),false);
  const entries=await pg.query('select bucket,used from public.ai_signed_daily_limits order by bucket');
  assert.deepEqual(entries.rows,[{bucket:keyA,used:3},{bucket:'all',used:5},{bucket:keyB,used:2}].sort((a,b)=>a.bucket.localeCompare(b.bucket)));
  // Rollback can't partially charge accounts or the shared budget.
  await pg.exec('begin');assert.equal(await take(keyB,10,10,1),true);await pg.exec('rollback');
  assert.equal((await one("select used from public.ai_signed_daily_limits where bucket='all'")).used,5);
  await pg.exec("insert into public.ai_signed_daily_limits values ((now() at time zone 'UTC')::date-8,'all',1)");
  assert.equal(await take(keyB,10,10,1),true);
  assert.equal((await one("select count(*)::int n from public.ai_signed_daily_limits where utc_day < (now() at time zone 'UTC')::date-7")).n,0);
  await pg.exec('reset role');
  // Reapplication preserves counters and grants.
  await pg.exec(sql);
  assert.equal((await one("select used from public.ai_signed_daily_limits where bucket='all'")).used,6);
  console.log('PASS: strict grants, RLS, invoker, invalid inputs, weighted account/global limits, rollback, retention and idempotent migration');
} finally { await pg.close(); }
