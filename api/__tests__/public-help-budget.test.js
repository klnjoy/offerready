'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const budget = require('../_lib/publicHelpBudget');
const handler = require('../ask');
const rateLimit = require('../_lib/rateLimit');
const ENV = { SUPABASE_URL:'https://fictional.supabase.test', SUPABASE_SERVICE_ROLE_KEY:'fixture-secret', AI_HELP_RATE_SALT:'fixture-salt' };
const req = (question='Explain a data pipeline', stream=false, extra={}) => ({method:'POST',headers:{origin:'https://getofferready.app','x-real-ip':'203.0.113.7'},body:{question,stream,...extra}});
function res() {
  return { code:200, headers:{}, body:'', writableEnded:false, status(c){this.code=c;return this},setHeader(k,v){this.headers[k.toLowerCase()]=v;return this},end(v){this.body+=v||'';this.writableEnded=true},write(v){this.body+=v;return true},on(){},flushHeaders(){} };
}
const reply = v => ({ok:true,json:async()=>v});
const denied = async () => reply(false);
const allowed = async () => reply(true);

test('request reservation sends only aggregate limits and a daily rotating HMAC, not raw address or prompt', async () => {
  let calls=0;
  const value=await budget.reserve(req(),{env:ENV,fetchImpl:async (url,opts)=>{
    calls++;
    assert.equal(url, ENV.SUPABASE_URL+'/rest/v1/rpc/take_ai_help');
    assert.equal(opts.headers.Authorization,'Bearer fixture-secret');
    const body=JSON.parse(opts.body);
    assert.deepEqual(Object.keys(body).sort(),['p_network_key','p_per_day','p_per_key']);
    assert.match(body.p_network_key,/^[a-f0-9]{64}$/);
    assert.equal(body.p_per_day,300);
    assert.equal(body.p_per_key,40);
    assert.doesNotMatch(opts.body,/203\.0\.113\.7|Explain a data pipeline|fixture-secret/);
    return reply(true);
  }});
  assert.equal(value,'allowed'); assert.equal(calls,1);
  const a=new Date('2026-12-27T10:00:00Z'), b=new Date('2026-12-28T10:00:00Z');
  assert.notEqual(budget.networkKey(req(),'fixture-salt',a),budget.networkKey(req(),'fixture-salt',b));
  assert.equal(budget.networkKey(req(),'fixture-salt',a),budget.networkKey(req(),'fixture-salt',a));
});
test('explicit zero stops public requests; bad/missing config and bad RPC results fail closed', async () => {
  const no=()=>{throw new Error('network must not be called')};
  assert.equal(await budget.reserve(req(),{env:{...ENV,AI_HELP_MAX_PER_DAY:'0'},fetchImpl:no}),'limited');
  assert.equal(await budget.reserve(req(),{env:{...ENV,AI_HELP_MAX_PER_DAY:'-1'},fetchImpl:no}),'unavailable');
  assert.equal(await budget.reserve(req(),{env:{...ENV,AI_HELP_MAX_PER_NETWORK:'10001'},fetchImpl:no}),'unavailable');
  assert.equal(await budget.reserve(req(),{env:{},fetchImpl:no}),'unavailable');
  assert.equal(await budget.reserve(req(),{env:ENV,fetchImpl:denied}),'limited');
  assert.equal(await budget.reserve(req(),{env:ENV,fetchImpl:async()=>reply('true')}),'unavailable');
  assert.equal(await budget.reserve(req(),{env:ENV,fetchImpl:async()=>reply(null)}),'unavailable');
  assert.equal(await budget.reserve(req(),{env:ENV,fetchImpl:async()=>({ok:false,status:503})}),'unavailable');
  assert.equal(await budget.reserve(req(),{env:ENV,fetchImpl:async()=>{throw Error('offline')}}),'unavailable');
});
test('hung reservation or body cannot cause a model call or automatic retry', async()=>{
  let n=0, signal;
  const value=await budget.reserve(req(),{env:ENV,timeoutMs:15,fetchImpl:(_url,opts)=>{n++;signal=opts.signal;return new Promise(()=>{})}});
  assert.equal(value,'unavailable');assert.equal(n,1);assert.equal(signal.aborted,true);
  assert.equal(await budget.reserve(req(),{env:ENV,timeoutMs:15,fetchImpl:async()=>({ok:true,json:()=>new Promise(()=>{})})}),'unavailable');
});
test('end-to-end mock: public JSON and SSE are protected before OpenAI, invalid input and topic list are free',async()=>{
  const keys=['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','AI_HELP_RATE_SALT','AI_HELP_MAX_PER_DAY','AI_HELP_MAX_PER_NETWORK','OPENAI_API_KEY'];
  const prior=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  Object.assign(process.env,ENV,{OPENAI_API_KEY:'fixture-openai-key'});
  delete process.env.AI_HELP_MAX_PER_DAY;delete process.env.AI_HELP_MAX_PER_NETWORK;
  rateLimit._internal._reset();
  const real=global.fetch;
  let reserved=0,model=0,permitted=false,down=false;
  global.fetch=async(url)=>{
    if(String(url).endsWith('/rest/v1/rpc/take_ai_help')){
      reserved++;return down?{ok:false,status:503}:reply(permitted);
    }
    if(String(url).startsWith('https://api.openai.com/')){
      model++;return {ok:true,status:200,json:async()=>({choices:[{message:{content:'Practice before your interview.'}}]})};
    }
    throw Error('unexpected network attempt');
  };
  try {
    let out=res();await handler({method:'GET',headers:{}},out);
    assert.equal(out.code,200);
    out=res();await handler({method:'OPTIONS',headers:{}},out);
    assert.equal(out.code,204);
    out=res();await handler(req(''),out);assert.equal(out.code,400);
    out=res();await handler(req('x'.repeat(801)),out);assert.equal(out.code,413);
    assert.equal(reserved,0);assert.equal(model,0);
    // Attempted unknown purpose is still charged to the public lane.
    for(const stream of [false,true]){
      out=res();await handler(req('Explain Spark',stream,{purpose:'bogus'}),out);
      assert.equal(out.code,429);assert.equal(out.headers['cache-control'],'no-store');
      assert.equal(JSON.parse(out.body).code,'help_daily_limit');
      assert.ok(Number(out.headers['retry-after'])>0 && Number(out.headers['retry-after'])<=86400);
    }
    assert.equal(reserved,2);assert.equal(model,0);
    down=true;
    out=res();await handler(req('Explain Spark',true),out);
    assert.equal(out.code,503);assert.equal(model,0);assert.equal(reserved,3);
    assert.equal(JSON.parse(out.body).code,'help_temporarily_unavailable');
    down=false;permitted=true;
    out=res();await handler(req('Explain Spark'),out);
    assert.equal(out.code,200);assert.equal(model,1);assert.equal(reserved,4);
    // Legitimate JSON response shape remains the same when permission is reserved.
    assert.equal(JSON.parse(out.body).answer,'Practice before your interview.');
  }finally{
    global.fetch=real;
    for(const k of keys){if(prior[k]===undefined)delete process.env[k];else process.env[k]=prior[k]}
    rateLimit._internal._reset();
  }
});
