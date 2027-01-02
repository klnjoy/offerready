'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const F=require('../_lib/fitInventory');
const W=require('../_lib/fitResponseSchema');
const inventoryWire=x=>Object.fromEntries(x.units.map(r=>[r.id,r.disposition==='context'?'context':r.importance+'_'+r.dimension]));
const matchWire=x=>Object.fromEntries(x.rows.map(r=>[r.id,{status:r.status,evidenceQuotes:r.evidenceQuotes||(r.status==='missing'?[]:[r.evidence]),why:r.why||'fixture evidence',next:r.next||'fixture next step'}]));
const verifyWire=(x,units)=>{const ambiguous=units.filter(u=>!u.priority);return { ...(ambiguous.length?{coverageAudit:Object.fromEntries(ambiguous.map(u=>[u.id,x.disputedUnitIds.includes(u.id)?'disputed':'confirmed']))}:{}),rows:Object.fromEntries(x.rows.map(r=>[r.id,{status:r.status,why:r.why||'fixture review'}]))};};
function wire(sys,result,units){
  if(sys===F.EXTRACT||sys===F.AUDIT_INVENTORY)return inventoryWire(result);
  if(sys===F.MATCH)return matchWire(result);
  if(sys===F.VERIFY)return verifyWire(result,units);
  throw new Error('unexpected match response phase');
}
function verifyFormat(request,sys,units,criteria){
  const expected=sys===F.EXTRACT?W.inventoryFormat(units):sys===F.AUDIT_INVENTORY?W.auditFormat(units):sys===F.MATCH?W.matchFormat(criteria):W.verifyFormat(criteria,units);
  assert.deepEqual(request.response_format,expected);
}
const {sourcePriority}=require('../_lib/jdEvidence');
const {affirmativeResumeText}=require('../_lib/resumePolarity');

const jd='Required qualifications:\nPython and SQL.\nDesign scalable ETL/ELT pipelines.\nExcellent communication and cross-org collaboration.\nPreferred qualifications:\nExperience with one or more of the following:\n- Snowflake\n- Databricks\n- BigQuery\n';
const extra='Required qualifications:\nSQL and Python; production RAG; incident response, safe rollback and observability. Preferred: Snowflake Cortex, dbt, Terraform.';
const cv='Fictional data engineer. Built Python and SQL data pipelines. Designed incremental ETL. Presented metrics to internal data teams. Implemented Databricks CDC pipelines. Wrote dbt models. Terraform (not yet used). RAG is not something I have used.';
const disposition=(units)=>({units:units.map(u=>({id:u.id,disposition:'requirement',importance:u.priority||'essential',dimension:/communication|collaboration/i.test(u.source)?'behavioral':'technical'}))});
const inventory=(j)=>{const units=F.unitsFor(j);return F.validateInventory(disposition(units),units,j)};

test('fixed inventory covers explicit essentials, does not turn OR group into multiple requirements',()=>{
 const u=F.unitsFor(jd);
 assert.equal(u.length,4,JSON.stringify(u)); 
 assert.equal(u[2].priority,'essential');
 assert.match(u[3].source,/one or more.*Snowflake.*Databricks.*BigQuery/i);
 assert.equal(u[3].priority,'preferred');
 const i=F.validateInventory(disposition(u),u,jd);
 assert.equal(i.criteria.length,4);
 assert.equal(i.criteria[2].dimension,'behavioral');
});
test('omitted company units or skipped explicit criteria fail closed; fake labels never used',()=>{
 const u=F.unitsFor(jd);
 assert.equal(F.validateInventory({units:disposition(u).units.slice(0,1)},u,jd),null);
 let r=disposition(u);r.units[1]={id:u[1].id,disposition:'context'};assert.equal(F.validateInventory(r,u,jd),null);
 r=disposition(u);r.units[0].requirement='Terraform';r.units[0].importance='preferred';
 const i=F.validateInventory(r,u,jd);
 assert.match(i.criteria[0].source,/Python and SQL/);
 assert.equal(i.criteria[0].importance,'essential');
 assert.doesNotMatch(i.criteria[0].requirement,/Terraform/);
});
test('independent preferred tools remain separate; rollback and incident response essential',()=>{
 const i=inventory(extra);
 assert.equal(i.criteria.length,7,JSON.stringify(i.criteria));
 assert.equal(i.criteria[2].importance,'essential');
 assert.equal(i.criteria[3].importance,'essential');
 assert.deepEqual(i.criteria.slice(4).map(r=>r.requirement),['Snowflake Cortex','dbt','Terraform']);
});
test('fixed denominator rejects missing rows, wrong IDs, duplicates, invalid status and injected weights',()=>{
 const i=inventory(jd);
 const base=i.criteria.map(c=>({id:c.id,status:'missing',evidence:''}));
 assert.equal(F.validateRows({rows:base.slice(0,1)},i.criteria,cv),null);
 let x=base.map(r=>({...r}));x[1].id=x[0].id;assert.equal(F.validateRows({rows:x},i.criteria,cv),null);
 x=base.map(r=>({...r}));x[1].id='fake';assert.equal(F.validateRows({rows:x},i.criteria,cv),null);
 x=base.map(r=>({...r}));x[1].status='excellent';assert.equal(F.validateRows({rows:x},i.criteria,cv),null);
 x=base.map(r=>({...r,importance:'preferred',requirement:'fake'}));
 const rows=F.validateRows({rows:x},i.criteria,cv);
 assert.equal(rows[0].importance,'essential');assert.match(rows[0].requirement,/Python and SQL/);
});
test('positive evidence requires affirmative verbatim passage; independent reviewer cannot upgrade',()=>{
 const i=inventory(jd);
 const supplied=[
 {id:'u1',status:'supported',evidence:'Built Python and SQL data pipelines.'},
 {id:'u2',status:'partial',evidence:'Designed incremental ETL'},
 {id:'u3',status:'supported',evidence:'Presented metrics to internal data teams'},
 {id:'u4',status:'supported',evidence:'Implemented Databricks CDC pipelines'}];
 const rows=F.validateRows({rows:supplied},i.criteria,cv);
 assert.deepEqual(rows.map(r=>r.status),['supported','partial','supported','supported']);
 const verified=F.verifyRows({coverage:'complete',disputedUnitIds:[],rows:[{id:'u1',status:'supported'},{id:'u2',status:'supported'},{id:'u3',status:'partial'},{id:'u4',status:'supported'}]},rows);
 const result=F.finalizeMatch(i,rows.map(r=>verified.get(r.id)));
 assert.deepEqual(result.requirements.map(r=>r.status),['supported','partial','partial','supported']);
 assert.equal(result.matchScore,71); // 2+1+1+1 = 5/7
 assert.equal(result.behavioralScore,50);
 assert.equal(result.dimensionCoverage.architecture,0);
 assert.equal(result.architectureScore,undefined);
 assert.equal(F.verifyRows({coverage:'complete',disputedUnitIds:[],rows:[{id:'u1',status:'supported'}]},rows),null);
});
test('postfix, wrapped and aspiration controls reject false evidence; real positive elsewhere survives',()=>{
 for(const s of ['Terraform (not yet used).','RAG is not something I have used.','Skills to learn: RAG, Terraform','No experience with RAG and\nTerraform.']){
   assert.doesNotMatch(affirmativeResumeText(s),/Terraform|RAG/);
 }
 assert.match(affirmativeResumeText('No experience with Terraform. Built Terraform modules in a lab.'),/Built Terraform/);
 assert.match(affirmativeResumeText('Built jobs with no service downtime.'),/no service downtime/);
 const i=inventory(extra);
 const rows=F.validateRows({rows:i.criteria.map(c=>({id:c.id,status:'supported',evidence:c.source==='Terraform'?'Terraform':c.source==='production RAG'?'RAG':'Invented claim'}))},i.criteria,cv);
 assert.ok(rows.every(r=>r.status==='unverified'));
});
test('unrelated real quote denied by independent reviewer; literal named tool cannot be supported by Python quote even if verifier errs',()=>{
 const i=inventory(extra);
 const rows=F.validateRows({rows:i.criteria.map(c=>({id:c.id,status:c.source==='Terraform'||c.source.includes('incident response')?'supported':'missing',evidence:'Built Python and SQL data pipelines'}))},i.criteria,cv);
 const positive=rows.filter(r=>r.status==='supported');
 const reviewed=F.verifyRows({coverage:'complete',disputedUnitIds:[],rows:positive.map(r=>({id:r.id,status:r.source==='Terraform'?'supported':'missing'}))},positive);
 assert.equal(reviewed.get(positive.find(r=>r.source==='Terraform').id).status,'unverified');
 assert.equal(reviewed.get(positive.find(r=>r.source.includes('incident response')).id).status,'missing');
});
test('server-signed inventory stays stable for same posting and owner, rejects tampering and changed posting',()=>{
 const i=inventory(jd);
 const rows=F.validateRows({rows:i.criteria.map(c=>({id:c.id,status:'missing'}))},i.criteria,cv);
 const result=F.finalizeMatch(i,rows,'owner','job','fixture-key');
 assert.deepEqual(F.reuseInventory(result,F.unitsFor(jd),jd,'owner','job','fixture-key').criteria,i.criteria);
 assert.equal(F.reuseInventory(result,F.unitsFor(jd),jd,'other','job','fixture-key'),null);
 assert.equal(F.reuseInventory(result,F.unitsFor(jd+'Extra qualification.'),jd+'Extra qualification.','owner','job','fixture-key'),null);
 const forged=structuredClone(result);forged.fitInventory.units[0].importance='preferred';
 assert.equal(F.reuseInventory(forged,F.unitsFor(jd),jd,'owner','job','fixture-key'),null);
});
test('complete posting limit rejects truncation instead of silently rescaling score',()=>{
 assert.equal(F.unitsFor('Required qualification: '+ 'a'.repeat(12001)),null);
 assert.equal(sourcePriority('Required qualifications: Python and SQL','Required qualifications: Python and SQL.').importance,'essential');
});

test('authenticated route: extract without résumé, verify evidence, persist full fixed denominator, reuse signed inventory, fail closed without writes',async()=>{
  const auth=require('../_lib/supabaseAuth'), plans=require('../_lib/plans'), readiness=require('../_lib/readiness'), cost=require('../_lib/aiCost'), jobs=require('../_lib/jobs'), rate=require('../_lib/rateLimit');
  const methods=[[auth,'getUser'],[plans,'checkQuota'],[readiness,'ownsJob'],[readiness,'getGapAnalysis'],[readiness,'saveGapAnalysis'],[readiness,'getPracticeSessions'],[readiness,'saveProgressSnapshot'],[jobs,'touchJobStats'],[jobs,'getJob'],[cost,'track']].map(([o,k])=>[o,k,o[k]]);
  const env={SUPABASE_URL:'https://fictional.supabase.test',SUPABASE_SERVICE_ROLE_KEY:'fixture-secret',AI_SIGNED_RATE_SALT:'fixture-salt',OPENAI_API_KEY:'fixture-key'};
  const old=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  const originalFetch=global.fetch;
  Object.assign(process.env,env);
  const units=F.unitsFor(jd); const ids=units.map(u=>u.id);
  let saved=null,writes=0,history=[],reserved=[],bad=false,blocked=false,denySecond=false,sourceDispute=false;
  auth.getUser=async()=>({id:'fixture-owner'});
  plans.checkQuota=async()=>({ok:true,plan:'pro',used:0,limit:40});
  readiness.ownsJob=async()=>true;
  readiness.getGapAnalysis=async()=>saved?{result:saved}:null;
  readiness.saveGapAnalysis=async(user,job,result)=>{assert.equal(user,'fixture-owner');assert.equal(job,'fixture-job');writes++;saved=result;return{id:'fixture-gap',result,match_score:result.matchScore}};
  readiness.getPracticeSessions=async()=>[];
  readiness.saveProgressSnapshot=async()=>{};
  jobs.touchJobStats=async()=>{};
  jobs.getJob=async(user,job)=>user==='fixture-owner'&&job==='fixture-job'?{title:'Fictional Data Engineer',job_description:jd}:null;
  cost.track=async()=>{};
  global.fetch=async(url,opts)=>{
    if(String(url).endsWith('/rpc/take_signed_ai')){
      const {p_units}=JSON.parse(opts.body);reserved.push(p_units);
      return {ok:true,status:200,json:async()=>!(denySecond&&reserved.length===2)};
    }
    if(String(url).includes('api.openai.com')){
      const p=JSON.parse(opts.body);const sys=p.messages[0].content, msg=p.messages[1].content;
      verifyFormat(p,sys,units,inventory(jd).criteria);
      let result;
      if(sys===F.EXTRACT){
        history.push('extract');assert.doesNotMatch(msg,/Built Python and SQL data pipelines|Substituted client posting/);assert.match(msg,/Design scalable ETL/);
        result=disposition(units);
      }else if(sys===F.AUDIT_INVENTORY){
        history.push('audit');assert.doesNotMatch(msg,/Built Python and SQL data pipelines/);
        if(sourceDispute)return {ok:true,status:200,json:async()=>({model:'fixture',choices:[{finish_reason:'stop',message:{content:JSON.stringify({...inventoryWire(disposition(units)),[ids[0]]:'source_disputed'})}}]})};
        result=disposition(units);
      }else if(sys===F.MATCH){
        history.push('match');assert.match(msg,/FIXED|u1|u2/);
        result={rows:[
          {id:ids[0],status:'supported',evidence:'Built Python and SQL data pipelines'},
          {id:ids[1],status:'partial',evidence:'Designed incremental ETL'},
          {id:ids[2],status:'supported',evidence:'Built Python and SQL data pipelines'}, // exact but unrelated
          {id:ids[3],status:'supported',evidence:'Implemented Databricks CDC pipelines'}]};
        if(bad)result.rows.pop();
      }else if(sys===F.VERIFY){
        history.push('verify');
        if(blocked)return new Response(JSON.stringify({error:{code:'project_spend_limit_exceeded'}}),{status:429});
        result={coverage:'complete',disputedUnitIds:[],rows:ids.map((id,i)=>({id,status:i===2?'missing':i===1?'partial':'supported',why:'Verified fixture outcome'}))};
      }else throw Error('unexpected provider prompt');
      return {ok:true,status:200,json:async()=>({model:'fixture',choices:[{finish_reason:'stop',message:{content:JSON.stringify(wire(sys,result,units))}}]})};
    }
    throw Error('unexpected external request');
  };
  function response(){return{code:0,headers:{},body:'',status(n){this.code=n;return this},setHeader(k,v){this.headers[k]=v;return this},end(s){this.body+=s||''},json(){return JSON.parse(this.body)}}}
  try{
    delete require.cache[require.resolve('../ai')];
    const handler=require('../ai');
    const request={method:'POST',headers:{authorization:'Bearer fixture'},body:{action:'gap_analysis',jobDescription:'Substituted client posting: only Python is required.',resumeText:cv,job_id:'fixture-job',previousRequirements:[{requirement:'fabricated',status:'supported'}]}};
    const invoke=async()=>{rate._internal._reset();const res=response();await handler(request,res);return res};
    denySecond=true;const budget=await invoke();assert.equal(budget.code,429);assert.deepEqual(history,[]);assert.equal(writes,0);denySecond=false;reserved=[];
    sourceDispute=true;assert.equal((await invoke()).code,502);assert.deepEqual(history,['extract','audit']);assert.equal(writes,0);sourceDispute=false;history=[];reserved=[];
    const first=await invoke();
    assert.equal(first.code,200,first.body); assert.deepEqual(history,['extract','audit','match','verify']);assert.deepEqual(reserved,[2,2]);
    assert.equal(writes,1);assert.equal(saved.matchScore,57); // 2+1+0+1 = 4/7
    assert.equal(saved.requirements[2].status,'missing');assert.equal(saved.requirements[2].evidence,'');
    assert.equal(saved.requirements.length,4);
    const sealed=saved.fitInventory.seal;assert.match(sealed,/^[a-f0-9]{64}$/);
    history=[];reserved=[];
    const recheck=await invoke();assert.equal(recheck.code,200,recheck.body);
    assert.deepEqual(history,['match','verify']);assert.deepEqual(reserved,[2]);assert.equal(saved.fitInventory.seal,sealed);assert.equal(saved.matchScore,57);
    bad=true;history=[];
    const invalid=await invoke();assert.equal(invalid.code,502,invalid.body);assert.deepEqual(history,['match']);assert.equal(writes,2);
    bad=false;blocked=true;history=[];
    const paused=await invoke();assert.equal(paused.code,429,paused.body);assert.equal(paused.json().code,'ai_provider_paused');assert.equal(writes,2);
  }finally{
    for(const [o,k,v] of methods)o[k]=v;
    global.fetch=originalFetch;
    for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v}
    rate._internal._reset();
  }
});
test('reviewer detecting a potentially false missing verdict flags disagreement without unverified credit',()=>{
 const i=inventory(jd);
 const rows=F.validateRows({rows:i.criteria.map(c=>({id:c.id,status:'missing'}))},i.criteria,cv);
 const reviewed=F.verifyRows({coverage:'complete',disputedUnitIds:[],rows:rows.map((r,n)=>({id:r.id,status:n===0?'supported':'missing',why:'found related evidence'}))},rows);
 assert.equal(reviewed.get(rows[0].id).status,'unverified');
 assert.equal(F.finalizeMatch(i,rows.map(r=>reviewed.get(r.id))).matchScore,0);
});
test('compound requirements can cite multiple independent affirmative passages; invalid citation receives no credit',()=>{
 const i=inventory(jd);
 const resume='Built Python workflows for ingestion. Wrote SQL transformations for finance. No experience with RAG.';
 const entries=i.criteria.map(c=>({id:c.id,status:'missing',evidenceQuotes:[]}));
 entries[0]={id:i.criteria[0].id,status:'supported',evidenceQuotes:['Built Python workflows for ingestion','Wrote SQL transformations for finance']};
 const verified=F.validateRows({rows:entries},i.criteria,resume);
 assert.deepEqual(verified[0].evidenceQuotes,entries[0].evidenceQuotes);
 assert.equal(verified[0].status,'supported');
 entries[0].evidenceQuotes.push('No experience with RAG');
 assert.equal(F.validateRows({rows:entries},i.criteria,resume)[0].status,'unverified');
});
test('markdown headings and intervening employer context do not silently misclassify later requirements',()=>{
 const u=F.unitsFor('## Required Qualifications\n- SQL\n- Databricks\n**Preferred Qualifications**\n- Terraform\nAbout Acme\nWe are a global company.');
 assert.deepEqual(u.map(x=>x.priority),['essential','essential','preferred',null]);
});
test('unheaded explicit qualifications and wrapped lines cannot be silently omitted',()=>{
 const u=F.unitsFor('About the role: Join a collaborative team.\n5+ years of experience\nin data engineering.\nExperience with Spark.\nTerraform preferred.');
 assert.ok(u.some(x=>x.source==='5+ years of experience in data engineering.'&&x.priority==='essential'),JSON.stringify(u));
 assert.ok(u.some(x=>x.source==='Experience with Spark.'&&x.priority==='essential'));
 assert.ok(u.some(x=>x.source==='Terraform preferred.'&&x.priority==='preferred'));
});
test('literal acronym can use a verified spelled-out equivalent, but SQL is not NoSQL',()=>{
 const d='Required qualifications:\nRAG\nSQL\nProficiency with data systems.';
 const i=inventory(d);
 const resume='Built retrieval-augmented generation applications. Worked with NoSQL stores.';
 const rows=F.validateRows({rows:i.criteria.map(c=>({id:c.id,status:c.source==='RAG'||c.source==='SQL'?'supported':'missing',evidence:c.source==='RAG'?'Built retrieval-augmented generation applications':'Worked with NoSQL stores'}))},i.criteria,resume);
 const reviewed=F.verifyRows({coverage:'complete',disputedUnitIds:[],rows:rows.map(r=>({id:r.id,status:r.status==='missing'?'missing':'supported'}))},rows);
 assert.equal(reviewed.get(rows[0].id).status,'supported');
 assert.equal(reviewed.get(rows[1].id).status,'unverified');
});
test('independent coverage audit can detect a requirement wrongly excluded as context, and refuse any score',()=>{
 const d='About the role: Build private data assistants.\nRequired qualifications:\nSQL.';
 const u=F.unitsFor(d);
 const dispositions=disposition(u);dispositions.units[0]={id:u[0].id,disposition:'context'};
 const i=F.validateInventory(dispositions,u,d);assert.equal(i.criteria.length,1);
 const rows=F.validateRows({rows:[{id:i.criteria[0].id,status:'supported',evidence:'Built SQL transformations'}]},i.criteria,'Built SQL transformations.');
 const prompt=F.verifyMessage(rows,'Built SQL transformations.',u,i);
 assert.match(prompt,/Build private data assistants/);
 assert.match(prompt,/"disposition":"context"/);
 assert.equal(F.verifyRows({coverage:'incomplete',disputedUnitIds:[u[0].id],rows:rows.map(r=>({id:r.id,status:'supported'}))},rows),null);
 assert.equal(F.verifyRows({coverage:'complete',disputedUnitIds:[u[0].id],rows:rows.map(r=>({id:r.id,status:'supported'}))},rows),null);
});

test('recognize key duties and reset preferred priority at interview/process headings',()=>{
 const d='About the role\nJoin our data team.\nKey Responsibilities\n- Operate pipelines.\n- Reconcile usage.\nQualifications\n- Python and SQL.\nPreferred Skills\nExperience with one or more of the following:\n - Snowflake, BigQuery, or Databricks\n - dbt, Airflow, or orchestration\n - retrieval-augmented generation\nInterview: explain a design. This is a developer QA record only.';
 const u=F.unitsFor(d);
 assert.equal(u.find(x=>x.source.includes('Operate pipelines')).priority,'essential');
 assert.equal(u.find(x=>x.source.includes('Reconcile usage')).priority,'essential');
 assert.ok(!u.some(x=>x.source==='Key Responsibilities'));
 const choice=u.find(x=>x.alternatives);
 assert.equal(choice.priority,'preferred');
 assert.deepEqual(choice.alternatives,['Snowflake, BigQuery, or Databricks','dbt, Airflow, or orchestration','retrieval-augmented generation']);
 assert.match(choice.source,/- Snowflake, BigQuery, or Databricks - dbt/);
 assert.equal(u.find(x=>x.source.includes('explain a design')).priority,null);
 assert.equal(u.find(x=>x.source.includes('developer QA')).priority,null);
 assert.equal(F.needsInventoryAudit(u),true);
});

test('candidate-blind independent audit is bounded to source IDs, not candidate evidence',()=>{
 const d='About the role: Deliver data pipelines for customers. Required: Python. Preferred: dbt. Interview: explain a pipeline.';
 const u=F.unitsFor(d), first=disposition(u), independent=disposition(u);
 independent.units[0]={id:u[0].id,disposition:'context'};
 independent.units[3]={id:u[3].id,disposition:'context'};
 const a=F.validateInventory(first,u,d), b=F.validateInventory(independent,u,d);
 const chosen=F.chooseAuditedInventory(a,b);
 assert.equal(chosen.criteria.length,2);
 assert.equal(F.chooseAuditedInventory(a,null),null);
 assert.equal(F.chooseAuditedInventory(a,{...b,jdHash:'wrong'}),null);
 assert.equal(F.chooseAuditedInventory(a,{...b,units:b.units.slice(1)}),null);
 const rows=F.validateRows({rows:chosen.criteria.map(c=>({id:c.id,status:'missing'}))},chosen.criteria,'Built Python data pipelines.');
 assert.equal(F.verifyRows({coverage:'incomplete',disputedUnitIds:[u[0].id],rows:rows.map(r=>({id:r.id,status:'missing'}))},rows),null);
});

test('final verification diagnosis is fail-closed, bounded and never emits model text',()=>{
 const i=inventory(jd);const u=F.unitsFor(jd);
 const rows=F.validateRows({rows:i.criteria.map(c=>({id:c.id,status:'missing'}))},i.criteria,cv);
 const legit=rows.map(r=>({id:r.id,status:'missing',why:'Private quote never logged'}));
 assert.equal(F.verificationFailure({coverage:'complete',disputedUnitIds:[],rows:legit},rows,u),null);
 assert.deepEqual(F.verificationFailure(null,rows,u),{reason:'invalid_json'});
 assert.deepEqual(F.verificationFailure({coverage:'complete',disputedUnitIds:['u1','private résumé words','u999'],rows:legit},rows,u),{reason:'coverage_disputed',disputedIds:['u1'],reportedCount:3});
 assert.deepEqual(F.verificationFailure({coverage:'complete',disputedUnitIds:[],rows:legit.slice(1)},rows,u),{reason:'row_count',expected:4,received:3});
 assert.equal(F.verificationFailure({coverage:'complete',disputedUnitIds:[],rows:[...legit.slice(0,3),legit[0]]},rows,u).reason,'duplicate_row_id');
 assert.equal(F.verificationFailure({coverage:'complete',disputedUnitIds:[],rows:[...legit.slice(0,3),{id:'private invalid id',status:'missing'}]},rows,u).reason,'unknown_row_id');
 assert.equal(F.verificationFailure({coverage:'complete',disputedUnitIds:[],rows:[...legit.slice(0,3),{...legit[3],status:'private bogus status'}]},rows,u).reason,'invalid_row_status');
});

test('authenticated ambiguous posting reserves four calls, audits blind, persists only independently verified results',async()=>{
 const auth=require('../_lib/supabaseAuth'),plans=require('../_lib/plans'),readiness=require('../_lib/readiness'),cost=require('../_lib/aiCost'),jobs=require('../_lib/jobs'),rate=require('../_lib/rateLimit');
 const methods=[[auth,'getUser'],[plans,'checkQuota'],[readiness,'ownsJob'],[readiness,'getGapAnalysis'],[readiness,'saveGapAnalysis'],[readiness,'getPracticeSessions'],[readiness,'saveProgressSnapshot'],[jobs,'touchJobStats'],[jobs,'getJob'],[cost,'track']].map(([o,k])=>[o,k,o[k]]);
 const env={SUPABASE_URL:'https://fictional.supabase.test',SUPABASE_SERVICE_ROLE_KEY:'fixture-secret',AI_SIGNED_RATE_SALT:'fixture-salt',OPENAI_API_KEY:'fixture-key'};
 const old=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));const originalFetch=global.fetch;
 Object.assign(process.env,env);
 // Reproduce the long 39-unit contract with a wholly fictional posting.
 // No actual job or candidate record is stored in this test.
 const d=['About the role',...Array.from({length:5},(_,i)=>'Fictional company background note '+(i+1)+'.'),
   'Key Responsibilities',...Array.from({length:9},(_,i)=>'Operate fixture pipeline '+(i+1)+'.'),
   'Qualifications',...Array.from({length:8},(_,i)=>'Demonstrate fixture qualification '+(i+1)+'.'),
   'Preferred Skills','Experience with one or more of the following:','- Databricks','- dbt','- BigQuery','About FictionalCo',...Array.from({length:16},(_,i)=>'Fictional company legal note '+(i+1)+'.')].join('\n');
 const u=F.unitsFor(d), a=disposition(u), b=disposition(u);
 assert.equal(u.length,39);
 for(const unit of u.filter(x=>!x.priority))b.units[u.indexOf(unit)]={id:unit.id,disposition:'context'};
 const audited=F.validateInventory(b,u,d);
 assert(audited && audited.criteria.length===18);
 assert.deepEqual(audited.criteria.map(c=>c.id),Array.from({length:18},(_,i)=>'u'+(i+6)));
 let saved=null,writes=0,history=[],reserved=[],denySecond=false,invalidAudit=false,auditThrottle=false,auditRefusal=false,auditTruncated=false,disputed=false,explicitDispute=false;
 auth.getUser=async()=>({id:'fixture-owner'});plans.checkQuota=async()=>({ok:true,plan:'pro',used:0,limit:40});
 readiness.ownsJob=async()=>true;readiness.getGapAnalysis=async()=>saved?{result:saved}:null;
 readiness.saveGapAnalysis=async(user,job,result)=>{writes++;saved=result;return{id:'fixture-gap',result,match_score:result.matchScore}};
 readiness.getPracticeSessions=async()=>[];readiness.saveProgressSnapshot=async()=>{};jobs.touchJobStats=async()=>{};
 jobs.getJob=async()=>({title:'Fictional Data Engineer',job_description:d});cost.track=async()=>{};
 global.fetch=async(url,opts)=>{
   if(String(url).endsWith('/rpc/take_signed_ai')){
     const {p_units}=JSON.parse(opts.body);reserved.push(p_units);return{ok:true,status:200,json:async()=>!(denySecond&&reserved.length===2)};
   }
   if(String(url).includes('api.openai.com')){
     const request=JSON.parse(opts.body),sys=request.messages[0].content,msg=request.messages[1].content;
     verifyFormat(request,sys,u,audited.criteria);
     let result;
     if(sys===F.EXTRACT){history.push('extract');assert.doesNotMatch(msg,/Built Python transformations/);result=a;}
     else if(sys===F.AUDIT_INVENTORY){history.push('audit');assert.doesNotMatch(msg,/Built Python transformations/);if(auditThrottle)return new Response(JSON.stringify({error:{code:'project_spend_limit_exceeded'}}),{status:429});if(auditRefusal||auditTruncated)return {ok:true,status:200,json:async()=>({model:'fixture',choices:[{finish_reason:auditTruncated?'length':'stop',message:{content:auditTruncated?'{}':null,refusal:auditRefusal?'private refusal message':null}}]})};result=invalidAudit?{units:b.units.filter(x=>x.disposition==='requirement')}:b;}
     else if(sys===F.MATCH){history.push('match');assert.match(msg,/Built Python transformations/);result={rows:audited.criteria.map(c=>({id:c.id,status:'missing'}))};}
     else if(sys===F.VERIFY){history.push('verify');assert.match(msg,/TASK 1: ambiguous employer-source dispositions/);assert.match(msg,/TASK 2: fixed criteria/);assert.doesNotMatch(msg.split('TASK 2: fixed criteria')[0],/Operate fixture pipeline|Demonstrate fixture qualification/);assert.match(msg,/\"id\":\"u6\",\"source\":\"Operate fixture pipeline/);result={coverage:disputed?'incomplete':'complete',disputedUnitIds:disputed?[u[0].id]:[],rows:audited.criteria.map(c=>({id:c.id,status:'missing'}))};}
     else throw Error('unexpected provider prompt');
     const encoded=wire(sys,result,u);
     if(sys===F.VERIFY&&explicitDispute)encoded.coverageAudit.u6='disputed';
     return {ok:true,status:200,json:async()=>({model:'fixture',choices:[{finish_reason:'stop',message:{content:JSON.stringify(encoded)}}]})};
   }
   throw Error('unexpected network');
 };
 function response(){return{code:0,headers:{},body:'',status(n){this.code=n;return this},setHeader(k,v){this.headers[k]=v},end(s){this.body+=s||''},json(){return JSON.parse(this.body)}}}
 try {
   delete require.cache[require.resolve('../ai')];const handler=require('../ai');
   const req={method:'POST',headers:{authorization:'Bearer fixture'},body:{action:'gap_analysis',job_id:'fixture-job',resumeText:'Built Python transformations.'}};
   async function run(){rate._internal._reset();const res=response();await handler(req,res);return res;}
   denySecond=true;assert.equal((await run()).code,429);assert.deepEqual(reserved,[2,2]);assert.deepEqual(history,[]);assert.equal(writes,0);
   denySecond=false;reserved=[];invalidAudit=true;assert.equal((await run()).code,502);assert.deepEqual(history,['extract','audit']);assert.equal(writes,0);
   invalidAudit=false;reserved=[];history=[];auditThrottle=true;
   const paused=await run();assert.equal(paused.code,429,paused.body);assert.equal(paused.json().code,'ai_provider_paused');assert.deepEqual(history,['extract','audit']);assert.equal(writes,0);
   auditThrottle=false;reserved=[];history=[];auditRefusal=true;
   const refusal=await run();assert.equal(refusal.code,502);assert.doesNotMatch(refusal.body,/private refusal message/);assert.deepEqual(history,['extract','audit']);assert.equal(writes,0);
   auditRefusal=false;reserved=[];history=[];auditTruncated=true;assert.equal((await run()).code,502);assert.deepEqual(history,['extract','audit']);assert.equal(writes,0);
   auditTruncated=false;reserved=[];history=[];disputed=true;assert.equal((await run()).code,502);assert.deepEqual(history,['extract','audit','match','verify']);assert.equal(writes,0);
   disputed=false;explicitDispute=true;reserved=[];history=[];assert.equal((await run()).code,502);assert.deepEqual(history,['extract','audit','match','verify']);assert.equal(writes,0);
   explicitDispute=false;reserved=[];history=[];const ok=await run();assert.equal(ok.code,200,ok.body);assert.deepEqual(reserved,[2,2]);assert.deepEqual(history,['extract','audit','match','verify']);assert.equal(writes,1);assert.equal(saved.matchScore,0);const seal=saved.fitInventory.seal;
   reserved=[];history=[];assert.equal((await run()).code,200);assert.deepEqual(reserved,[2]);assert.deepEqual(history,['match','verify']);assert.equal(saved.fitInventory.seal,seal);
 }finally{
   for(const [o,k,v] of methods)o[k]=v;global.fetch=originalFetch;
   for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v}
   rate._internal._reset();
 }
});

test('process and benefits wording is visible to coverage audit but does not force an applicant qualification',()=>{
 const u=F.unitsFor('Required: Python. Preferred: dbt. What we offer: Required pension contributions. Interview process: A written response is required. Legal notice: Background checks are mandatory.');
 assert.equal(u.find(x=>x.source==='Python').priority,'essential');
 assert.equal(u.find(x=>x.source==='dbt').priority,'preferred');
 for(const r of u.filter(x=>/pension|written response|Background checks/.test(x.source)))assert.equal(r.priority,null);
 assert.equal(F.needsInventoryAudit(u),true);
});
