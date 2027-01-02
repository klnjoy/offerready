'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { classify429 } = require('../_lib/providerThrottle');

const pausedCodes = [
  'credit_balance_exhausted', 'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded', 'api_key_spend_limit_exceeded',
  'organization_usage_limit_exceeded', 'insufficient_quota', 'billing_hard_limit_reached',
];
const response429 = (error, headers={}) => new Response(JSON.stringify({error}), {
  status:429, headers:{'Content-Type':'application/json', ...headers},
});
const sensitive = 'PRIVATE-FICTIONAL-SENTINEL';

test('documented spend stops and legacy quota type suppress retries; raw provider data never leaves the classifier',async()=>{
  const warnings = [], orig=console.warn;
  console.warn=(...args)=>warnings.push(args.join(' '));
  try {
    for(const code of pausedCodes){
      const result=await classify429(response429({code,type:'insufficient_quota',message:sensitive},{'Retry-After':'10','x-request-id':'req_abcdefgh123456'}));
      assert.equal(result.payload.code,'ai_provider_paused');
      assert.equal(result.payload.retryable,false);
      assert.equal(result.retryAfter,null);
      assert.doesNotMatch(JSON.stringify(result), new RegExp(code+'|'+sensitive));
    }
    const fallback=await classify429(response429({type:'insufficient_quota',code:null,message:sensitive}));
    assert.equal(fallback.payload.code,'ai_provider_paused');
    assert.equal(fallback.payload.retryable,false);
    assert.equal(warnings.length,pausedCodes.length+1);
    assert.match(warnings[0],/reason=credit_balance_exhausted request_id=req_abcdefgh123456/);
    assert.doesNotMatch(warnings.join(' '),new RegExp(sensitive));
  } finally {console.warn=orig}
});

test('transient rate responses honor a normalized delay, and an explicit no-retry or unknown cause never promises a retry', async()=>{
  for(const [error,headers,expected] of [
    [{code:'rate_limit_exceeded'},{'Retry-After':'12'},12],
    [{code:'slow_down',type:'rate_limit_error'},{'Retry-After-Ms':'1200','Retry-After':'25'},2],
    [{type:'rate_limit_error'},{'Retry-After':'invalid'},null],
    [{type:'rate_limit_error'},{'Retry-After':'Fri, 01 Jan 2100 00:00:00 GMT'},null],
  ]){
    const result=await classify429(response429(error,headers));
    assert.equal(result.payload.code,'ai_provider_rate_limited');
    assert.equal(result.payload.retryable,true);
    assert.equal(result.retryAfter,expected);
  }
  for(const [error,headers] of [
    [{code:'rate_limit_exceeded'},{'x-should-retry':'false','Retry-After':'20'}],
    [{code:sensitive,type:sensitive,message:'insufficient_quota'}, {'x-request-id':sensitive}],
    [{message:'billing limit in free text is not an authenticated code'},{}],
  ]){
    const result=await classify429(response429(error,headers));
    assert.equal(result.payload.code,'ai_provider_unavailable');
    assert.equal(result.payload.retryable,false);
    assert.equal(result.retryAfter,null);
    assert.doesNotMatch(JSON.stringify(result),new RegExp(sensitive));
  }
});

test('untrusted provider error bodies are bounded and malformed, oversized or hung bodies return safe unavailable',async()=>{
  const invalid=new Response('broken JSON',{status:429});
  const huge=new Response(JSON.stringify({error:{code:'project_spend_limit_exceeded',message:'x'.repeat(17000)}}),{status:429});
  let canceled=false;
  const hung=new Response(new ReadableStream({pull(){return new Promise(()=>{})},cancel(){canceled=true}}),{status:429});
  for(const body of [invalid,huge,hung]){
    const result=await classify429(body,20);
    assert.equal(result.payload.code,'ai_provider_unavailable');
    assert.equal(result.payload.retryable,false);
  }
  assert.equal(canceled,true);
  const hungFixture=await classify429({json:()=>new Promise(()=>{})},10);
  assert.equal(hungFixture.payload.retryable,false);
});

function res(){return {code:0,headers:{},body:'',status(n){this.code=n;return this},setHeader(k,v){this.headers[k.toLowerCase()]=v;return this},end(s){this.body+=s||''},json(){return JSON.parse(this.body)}}}
test('all provider route/modes keep 429 separate from candidate plan limits; one attempt, no success metering or draft writes on a provider stop',async()=>{
  const auth=require('../_lib/supabaseAuth');
  const plans=require('../_lib/plans');
  const readiness=require('../_lib/readiness');
  const rate=require('../_lib/rateLimit');
  const aiCost=require('../_lib/aiCost');
  const jobs=require('../_lib/jobs');
  const savedMethods=[
    [auth,'getUser'],[plans,'checkQuota'],[plans,'recordUse'],[readiness,'ownsJob'],
    [readiness,'getQuestions'],[readiness,'getOtherJobPrompts'],[readiness,'getGapAnalysis'],
    [readiness,'saveGapAnalysis'],[readiness,'saveQuestions'],[readiness,'saveProgressSnapshot'],
    [jobs,'touchJobStats'],[aiCost,'track'],
  ].map(([o,k])=>[o,k,o[k]]);
  const env={
    SUPABASE_URL:'https://fictional.supabase.test',SUPABASE_SERVICE_ROLE_KEY:'fixture-secret',
    AI_SIGNED_RATE_SALT:'fixture-salt',OPENAI_API_KEY:'fixture-key',MOCK_SESSION_SECRET:'fixture-token',
  };
  const old=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  const originalFetch=global.fetch;
  Object.assign(process.env,env);
  let usage=0,writes=0,costLogs=0,model=0,reserved=0,provider;
  auth.getUser=async()=>({id:'verified-fictional-user'});
  plans.checkQuota=async()=>({ok:true,plan:'pro',used:1,limit:40});
  plans.recordUse=async()=>{usage++};
  readiness.ownsJob=async()=>true;
  readiness.getQuestions=async()=>[{prompt:'What is RAG?',model_answer:''}];
  readiness.getOtherJobPrompts=async()=>[];
  readiness.getGapAnalysis=async()=>null;
  for(const [o,k] of [[readiness,'saveGapAnalysis'],[readiness,'saveQuestions'],[readiness,'saveProgressSnapshot'],[jobs,'touchJobStats']])o[k]=async()=>{writes++};
  aiCost.track=async()=>{costLogs++};
  global.fetch=async(url)=>{
    if(/\/rpc\/(take_signed_ai|take_ai_help|take_anon_preview)$/.test(String(url))){
      reserved++;
      return {ok:true,status:200,json:async()=>true};
    }
    if(String(url).includes('api.openai.com')){model++;return provider();}
    throw Error('unexpected outbound request');
  };
  try {
    // Load handlers only after stubbing destructured imports.
    const ai=require('../ai'),ask=require('../ask'),mock=require('../premium/mock-turn'),grade=require('../premium/grade-answer'),scenario=require('../premium/scenarios');
    const jobDescription='Build data pipelines in Snowflake and maintain production SQL workloads. '.repeat(3);
    const resume='Fictional data engineer. Built data pipelines and wrote tests for late events and operational incidents. ';
    const job={title:'Data Engineer',skills:['SQL']};
    const m={session_id:'fixture_session',turn_index:0,question:'Tell me about a project.',transcript:'I built a data pipeline.'};
    const routes=[
      ['analysis',ai,{action:'analyze_jd',jobDescription}],
      ['anon preview',ai,{action:'analyze_jd',jobDescription},undefined,false],
      ['gap',ai,{action:'gap_analysis',jobDescription}],
      ['questions',ai,{action:'generate_questions',jobDescription}],
      ['model answers',ai,{action:'generate_model_answers',jobDescription,job_id:'fixture'}],
      ['topic questions',ai,{action:'topic_questions',topic:'RAG'}],
      ['coach',ai,{action:'copilot',question:'How would you test a RAG system?'}],
      ['story',ask,{purpose:'story_coach',question:'Help me explain a project.'}],
      ['story stream',ask,{purpose:'story_coach',question:'Help me explain a project.',stream:true}],
      ['public help',ask,{question:'Explain a data pipeline.'},undefined,false],
      ['public help stream',ask,{question:'Explain a data pipeline.',stream:true},undefined,false],
      ['draft',ask,{purpose:'story_draft',notes:'I built a data pipeline.'}],
      ['batch',ask,{purpose:'story_batch',resume}],
      ['interviewer',ask,{purpose:'interviewer_questions',interviewer:'peer'}],
      ['debrief',ask,{purpose:'debrief_fill',recap:'They asked about testing data systems.'}],
      ['mock start',mock,m],
      ['mock later',mock,{...m,turn_index:1,session_token:mock._internal.issueToken('verified-fictional-user',m.session_id)}],
      ['grade',grade,{prompt:'Explain a data pipeline.',answer:'I used SQL.'}],
      ['scenario',scenario,{targetRole:'Data Engineer'},{op:'generate'}],
      ['kit',ai,{resume_text:resume,job},{op:'appkit'}],
      ['tailor',ai,{bullets:['Built a pipeline'],resume_text:resume,job},{op:'tailor'}],
      ['tailor add',ai,{mode:'add',notes:'I built a data pipeline.',requirement:'SQL',job},{op:'tailor'}],
      ['tailor draft',ai,{mode:'draft',resume_text:resume,requirement:'SQL',job},{op:'tailor'}],
    ];
    const invoke=async ([label,handler,body,query,authorized=true])=>{
      rate._internal._reset();
      const out=res();
      await handler({method:'POST',headers:{'x-forwarded-for':'192.0.2.1',...(authorized?{authorization:'Bearer fixture'}:{})},body,query},out);
      return out;
    };
    for(const [error,expected,retryable] of [
      [{code:'project_spend_limit_exceeded',message:sensitive},'ai_provider_paused',false],
      [{code:'rate_limit_exceeded',type:'rate_limit_error',message:sensitive},'ai_provider_rate_limited',true],
    ]){
      provider=()=>response429(error,{'Retry-After':'19'});
      for(const route of routes){
        const previousModel=model,previousReserved=reserved;
        const out=await invoke(route);
        assert.equal(out.code,429,route[0]+': '+out.body);
        assert.equal(out.json().code,expected,route[0]);
        assert.equal(out.json().retryable,retryable);
        assert.equal(out.headers['cache-control'],'no-store');
        assert.equal(out.headers['retry-after'],retryable?'19':undefined);
        assert.doesNotMatch(out.body,new RegExp(sensitive+'|project_spend_limit_exceeded|rate_limit_exceeded'));
        assert.equal(out.json().upgrade,undefined);
        assert.equal(out.json().fallback,undefined);
        assert.equal(model,previousModel+1,route[0]+' did not make exactly one attempted provider request');
        assert.equal(reserved,previousReserved+(route[0]==='gap'?2:1),route[0]+' lost its existing guard');
      }
    }
    assert.equal(usage,0);assert.equal(writes,0);assert.equal(costLogs,0);
    // One pre-approved corrective attempt is preserved where the first output
    // is unreadable. A spend stop on that attempt is not masked as validation
    // failure and is never tried again.
    for(const name of ['questions','kit','tailor']){
      let attempts=0;
      provider=()=> ++attempts===1
        ? new Response(JSON.stringify({choices:[{message:{content:'invalid content'}}]}),{status:200})
        : response429({code:'api_key_spend_limit_exceeded',message:sensitive});
      const route=routes.find(r=>r[0]===name);
      const out=await invoke(route);
      assert.equal(out.code,429,name+': '+out.body);
      assert.equal(out.json().code,'ai_provider_paused');
      assert.equal(out.json().retryable,false);
      assert.equal(attempts,2,name);
      assert.equal(usage,0);
      assert.equal(writes,0);
    }
    assert.equal(model,52);assert.equal(reserved,51);assert.equal(costLogs,3); // successful-but-invalid first outputs still log actual provider use
    // If the optional Coach repair hits the provider stop, keep the usable
    // first result (and record its normal, single successful-use credit).
    const usable=JSON.stringify({
      question_type:'technical',headline:'Move the tables with dbt and Airflow',
      outline:[{point:'Run old and new side by side',source:'general',quote:''}],
      improved_answer:'I ran a seamless migration.',short_answer:'I ran a seamless migration.',
      key_points:['Parallel run','Cutover check','Rollback plan'],
      expert:{summary:'Run both pipelines and compare row counts before cutover.',points:['dbt tests','Airflow backfill']},
    });
    let rewriteAttempts=0;
    provider=()=> ++rewriteAttempts===1
      ? new Response(JSON.stringify({choices:[{message:{content:usable}}]}),{status:200})
      : response429({code:'api_key_spend_limit_exceeded'});
    const kept=await invoke(['coach usable first',ai,{action:'copilot',question:'How do you migrate a warehouse?'}]);
    assert.equal(kept.code,200,kept.body);
    assert.match(kept.json().result.improved_answer,/seamless/);
    assert.equal(rewriteAttempts,2);
    assert.equal(usage,1);assert.equal(writes,0);assert.equal(costLogs,4);

  }finally{
    for(const [o,k,v] of savedMethods)o[k]=v;
    for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v}
    global.fetch=originalFetch;
    rate._internal._reset();
  }
});
