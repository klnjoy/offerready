'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const budget = require('../_lib/signedAiBudget');
const ENV = { SUPABASE_URL:'https://fictional.supabase.test', SUPABASE_SERVICE_ROLE_KEY:'fixture-secret', AI_SIGNED_RATE_SALT:'fixture-salt' };
const reply = value => ({ ok:true, status:200, json:async()=>value });

test('reservation has a separate HMAC and bounded units; no raw user id or prompt', async () => {
  let calls=0;
  const id='fictional-account';
  assert.equal(await budget.reserve(id,2,{env:ENV,fetchImpl:async(url,opts)=>{
    calls++;
    assert.equal(url, ENV.SUPABASE_URL+'/rest/v1/rpc/take_signed_ai');
    assert.equal(opts.headers.Authorization,'Bearer fixture-secret');
    assert.deepEqual(JSON.parse(opts.body),{p_account_key:budget.accountKey(id,'fixture-salt'),p_per_account:200,p_per_day:1500,p_units:2});
    assert.doesNotMatch(opts.body,/fictional-account|fixture-secret/);
    return reply(true);
  }}),'allowed');
  assert.equal(calls,1);
  assert.notEqual(budget.accountKey(id,'fixture-salt'),budget.accountKey('other-account','fixture-salt'));
  assert.notEqual(budget.accountKey(id,'fixture-salt'),budget.accountKey(id,'new-salt'));
});

test('missing/bad config, invalid units and malformed/failed replies fail closed',async()=>{
  const never=()=>{throw Error('unexpected fetch')};
  for(const env of [{},{...ENV,AI_SIGNED_MAX_PER_ACCOUNT:'-1'},{...ENV,AI_SIGNED_MAX_PER_DAY:'10001'}])
    assert.equal(await budget.reserve('u',1,{env,fetchImpl:never}),'unavailable');
  assert.equal(await budget.reserve('u',1,{env:{...ENV,AI_SIGNED_MAX_PER_DAY:'0'},fetchImpl:never}),'limited');
  assert.equal(await budget.reserve('',1,{env:ENV,fetchImpl:never}),'unavailable');
  assert.equal(await budget.reserve('u',3,{env:ENV,fetchImpl:never}),'unavailable');
  for(const value of [null,'true',{},42]) assert.equal(await budget.reserve('u',1,{env:ENV,fetchImpl:async()=>reply(value)}),'unavailable');
  assert.equal(await budget.reserve('u',1,{env:ENV,fetchImpl:async()=>reply(false)}),'limited');
  assert.equal(await budget.reserve('u',1,{env:ENV,fetchImpl:async()=>({ok:false,status:503})}),'unavailable');
  assert.equal(await budget.reserve('u',1,{env:ENV,fetchImpl:never}),'unavailable');
});

test('timeout never retries even when fetch or response body never resolves',async()=>{
  let calls=0, signal;
  assert.equal(await budget.reserve('u',1,{env:ENV,timeoutMs:10,fetchImpl:(_url,opts)=>{calls++;signal=opts.signal;return new Promise(()=>{})}}),'unavailable');
  assert.equal(calls,1);assert.equal(signal.aborted,true);
  assert.equal(await budget.reserve('u',1,{env:ENV,timeoutMs:10,fetchImpl:async()=>({ok:true,json:()=>new Promise(()=>{})})}),'unavailable');
});

function response(){return {code:0,headers:{},body:'',status(n){this.code=n;return this},setHeader(k,v){this.headers[k.toLowerCase()]=v;return this},end(s){this.body+=s||''},json(){return JSON.parse(this.body)}}}
test('every signed-in provider route, including both mock turns and stream, denies before model or usage write',async()=>{
  const auth=require('../_lib/supabaseAuth');
  const plans=require('../_lib/plans');
  const readiness=require('../_lib/readiness');
  const rate=require('../_lib/rateLimit');
  const original=[auth.getUser,plans.checkQuota,plans.recordUse,readiness.ownsJob,readiness.getQuestions,readiness.getOtherJobPrompts,readiness.getGapAnalysis,global.fetch];
  const old=Object.fromEntries(Object.keys({...ENV,OPENAI_API_KEY:'',MOCK_SESSION_SECRET:''}).map(k=>[k,process.env[k]]));
  Object.assign(process.env,ENV,{OPENAI_API_KEY:'model-fixture',MOCK_SESSION_SECRET:'token-fixture'});
  let reserved=[], model=0, usage=0, down=false;
  auth.getUser=async()=>({id:'verified-fictional-user'});
  plans.checkQuota=async()=>({ok:true,plan:'pro',used:1,limit:40});
  plans.recordUse=async()=>{usage++};
  readiness.ownsJob=async()=>true;
  readiness.getQuestions=async()=>[{prompt:'What is RAG?',model_answer:''}];
  readiness.getOtherJobPrompts=async()=>[];
  readiness.getGapAnalysis=async()=>null;
  global.fetch=async(url,opts)=>{
    if(String(url).endsWith('/rest/v1/rpc/take_signed_ai')){
      const body=JSON.parse(opts.body);reserved.push(body);
      assert.equal(body.p_account_key,budget.accountKey('verified-fictional-user','fixture-salt'));
      return down?{ok:false,status:503}:reply(false);
    }
    if(String(url).includes('api.openai.com')) model++;
    throw Error('unexpected outbound request');
  };
  try {
    const ai=require('../ai'),ask=require('../ask'),mock=require('../premium/mock-turn'),grade=require('../premium/grade-answer'),scenario=require('../premium/scenarios');
    const jobDescription='Build data pipelines in Snowflake and maintain production SQL workloads. '.repeat(3);
    const resume='Fictional data engineer. Built data pipelines and wrote tests for late events and operational incidents. ';
    const job={title:'Data Engineer',skills:['SQL']};
    const m={session_id:'fixture_session',turn_index:0,question:'Tell me about a project.',transcript:'I built a data pipeline.'};
    const routes=[
      [ai,{action:'analyze_jd',jobDescription},1],
      [ai,{action:'gap_analysis',jobDescription},2],
      [ai,{action:'generate_questions',jobDescription},2],
      [ai,{action:'generate_model_answers',jobDescription,job_id:'fixture'},1],
      [ai,{action:'topic_questions',topic:'RAG'},1],
      [ai,{action:'copilot',question:'How would you test a RAG system?'},2],
      [ask,{purpose:'story_coach',question:'Help me explain a project.'},1],
      [ask,{purpose:'story_coach',question:'Help me explain a project.',stream:true},1],
      [ask,{purpose:'story_draft',notes:'I built a data pipeline.'},1],
      [ask,{purpose:'story_batch',resume},1],
      [ask,{purpose:'interviewer_questions',interviewer:'peer'},1],
      [ask,{purpose:'debrief_fill',recap:'They asked about testing data systems.'},1],
      [mock,m,1],
      [mock,{...m,turn_index:1,session_token:mock._internal.issueToken('verified-fictional-user',m.session_id)},1],
      [grade,{prompt:'Explain a data pipeline.',answer:'I used SQL.'},1],
      [scenario,{targetRole:'Data Engineer'},1,{op:'generate'}],
      [ai,{resume_text:resume,job},2,{op:'appkit'}],
      [ai,{bullets:['Built a pipeline'],resume_text:resume,job},2,{op:'tailor'}],
      [ai,{mode:'add',notes:'I built a data pipeline.',requirement:'SQL',job},1,{op:'tailor'}],
      [ai,{mode:'draft',resume_text:resume,requirement:'SQL',job},1,{op:'tailor'}],
    ];
    for(const fail of [false,true]){
      down=fail;
      for(const [handler,body,units,query] of routes){
        rate._internal._reset();
        const out=response(),before=reserved.length;
        await handler({method:'POST',headers:{authorization:'Bearer fixture'},body,query},out);
        assert.equal(out.code,fail?503:429,JSON.stringify(body)+': '+out.body);
        assert.equal(out.json().code,fail?'ai_temporarily_unavailable':'ai_daily_safety_limit');
        assert.equal(out.headers['cache-control'],'no-store');
        if(!fail)assert.ok(Number(out.headers['retry-after'])>0);
        assert.equal(reserved.length,before+1);
        assert.equal(reserved.at(-1).p_units,units);
      }
    }
    assert.equal(model,0);assert.equal(usage,0);
    assert.equal(reserved.length,40);
  }finally{
    [auth.getUser,plans.checkQuota,plans.recordUse,readiness.ownsJob,readiness.getQuestions,readiness.getOtherJobPrompts,readiness.getGapAnalysis,global.fetch]=original;
    for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v}
    rate._internal._reset();
  }
});
