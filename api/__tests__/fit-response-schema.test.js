'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const S=require('../_lib/fitResponseSchema');
const F=require('../_lib/fitInventory');
const rows39=Array.from({length:39},(_,i)=>({id:'u'+(i+1),priority:i<17?'essential':i===17?'preferred':null}));
const valid39=Object.fromEntries(rows39.map(u=>[u.id,u.priority?u.priority+'_technical':'context']));
function checkSchema(s){
 assert.equal(s.type,'json_schema');assert.equal(s.json_schema.strict,true);
 function visit(v){
   if(v.type==='object'){assert.equal(v.additionalProperties,false);assert.deepEqual(v.required,Object.keys(v.properties));}
   if(v.properties)Object.values(v.properties).forEach(visit);
   if(v.$defs)Object.values(v.$defs).forEach(visit);
   if(v.items)visit(v.items);
 }
 visit(s.json_schema.schema);
}

test('39-ID inventory schema includes every explicit and context source unit, with fixed priority and no extra keys',()=>{
 const schema=S.inventoryFormat(rows39);checkSchema(schema);
 assert.deepEqual(schema.json_schema.schema.required,rows39.map(u=>u.id));
 assert.equal(schema.json_schema.schema.properties.u1.$ref,'#/$defs/essential');
 assert.equal(schema.json_schema.schema.properties.u18.$ref,'#/$defs/preferred');
 assert.equal(schema.json_schema.schema.properties.u39.$ref,'#/$defs/unheaded');
 assert(!schema.json_schema.schema.$defs.essential.enum.includes('context'));
 assert(!schema.json_schema.schema.$defs.preferred.enum.includes('essential_technical'));
 assert(schema.json_schema.schema.$defs.unheaded.enum.includes('context'));
 const out=S.decodeInventory(JSON.stringify(valid39),rows39);
 assert.equal(out.error,null);assert.equal(out.data.units.length,39);
 assert.equal(out.data.units.filter(u=>u.disposition==='requirement').length,18);
 assert.equal(out.data.units.filter(u=>u.disposition==='context').length,21);
 const incomplete={...valid39};delete incomplete.u39;
 assert.deepEqual(S.decodeInventory(JSON.stringify(incomplete),rows39).error,{reason:'key_set_mismatch',expectedCount:39,receivedCount:38,missingIds:['u39'],unexpectedCount:0});
});

test('strict inventory decoder rejects context omissions, invented IDs, explicit priority changes and arbitrary values',()=>{
 const omitted=Object.fromEntries(rows39.filter(x=>x.priority).map(x=>[x.id,valid39[x.id]]));
 const wrong=S.decodeInventory(JSON.stringify(omitted),rows39);
 assert.equal(wrong.error.reason,'key_set_mismatch');assert.equal(wrong.error.missingIds.length,21);
 const extra={...valid39,'private résumé text':'context'};
 const ex=S.decodeInventory(JSON.stringify(extra),rows39);
 assert.equal(ex.error.reason,'key_set_mismatch');assert.equal(ex.error.unexpectedCount,1);
 assert.doesNotMatch(JSON.stringify(ex.error),/private résumé text/);
 for(const bad of ['context','preferred_technical','invented','private text',null]){
  assert.deepEqual(S.decodeInventory(JSON.stringify({...valid39,u1:bad}),rows39).error,{reason:'invalid_classification',unitId:'u1'});
 }
 assert.equal(S.decodeInventory(JSON.stringify({units:[]}),rows39).error.reason,'key_set_mismatch');
 assert.equal(S.decodeInventory('not json',rows39).error.reason,'invalid_json');
});

test('source-only audit detects actual explicit priority or role parsing error before candidate evidence',()=>{
 const schema=S.auditFormat(rows39);checkSchema(schema);
 assert(schema.json_schema.schema.$defs.essential.enum.includes('source_disputed'));
 assert(schema.json_schema.schema.$defs.preferred.enum.includes('source_disputed'));
 assert(!schema.json_schema.schema.$defs.unheaded.enum.includes('source_disputed'));
 assert.equal(S.decodeInventory(JSON.stringify(valid39),rows39,{sourceAudit:true}).error,null);
 const disputed={...valid39,u1:'source_disputed',u18:'source_disputed'};
 assert.deepEqual(S.decodeInventory(JSON.stringify(disputed),rows39,{sourceAudit:true}).error,{reason:'source_priority_disputed',disputedIds:['u1','u18'],reportedCount:2});
 assert.equal(S.decodeInventory(JSON.stringify(disputed),rows39).error.reason,'invalid_classification');
 assert.equal(S.decodeInventory(JSON.stringify({...valid39,u39:'source_disputed'}),rows39,{sourceAudit:true}).error.reason,'invalid_classification');
});

test('duplicate and escaped duplicate JSON keys fail, with no raw-key disclosure',()=>{
 const one=[{id:'u1',priority:'essential'}];
 for(const raw of ['{"u1":"essential_technical","u1":"essential_behavioral"}','{"u1":"essential_technical","\\u00751":"essential_behavioral"}']){
  assert.equal(S.decodeInventory(raw,one).error.reason,'duplicate_json_key');
 }
 const raw='{"u1":{"status":"supported","status":"missing","evidenceQuotes":[],"why":"one","next":"two"}}';
 assert.equal(S.decodeMatch(raw,one).error.reason,'duplicate_json_key');
 assert.equal(S.decodeMatch(JSON.stringify({u1:{status:'missing',evidenceQuotes:[],why:'a string with literal {"status":"something"} and "u1":',next:'next'}}),one).error,null);
});

test('schema limits: 100 exact inventory keys and 48 criterion keys using shared definitions',()=>{
 const units=Array.from({length:100},(_,i)=>({id:'u'+(i+1),priority:i<48?'essential':null}));
 const criteria=units.slice(0,48);const a=S.inventoryFormat(units),b=S.matchFormat(criteria),c=S.verifyFormat(criteria,units);
 [a,b,c].forEach(checkSchema);
 assert.equal(a.json_schema.schema.required.length,100);
 assert.equal(b.json_schema.schema.required.length,48);
 assert.equal(c.json_schema.schema.properties.rows.required.length,48);
 assert.equal(c.json_schema.schema.properties.coverageAudit.required.length,52);
 assert.deepEqual(c.json_schema.schema.properties.coverageAudit.required,units.slice(48).map(u=>u.id));
 assert.equal(Object.keys(b.json_schema.schema.$defs).length,1);
 assert.equal(Object.keys(c.json_schema.schema.$defs).length,2);
});

test('match response requires every criterion and only documented status, quotes, why and next fields',()=>{
 const criteria=[{id:'u1'},{id:'u2'}];
 const good={u1:{status:'supported',evidenceQuotes:['Built Python transformations'],why:'Shows implementation',next:'Explain scope'},u2:{status:'missing',evidenceQuotes:[],why:'No evidence',next:'Learn skill'}};
 assert.deepEqual(S.decodeMatch(JSON.stringify(good),criteria).data.rows,[{id:'u1',...good.u1},{id:'u2',...good.u2}]);
 assert.equal(S.decodeMatch(JSON.stringify({u1:good.u1}),criteria).error.reason,'key_set_mismatch');
 for(const bad of [
   {...good.u1,score:100}, {...good.u1,status:'unverified'}, {...good.u1,evidenceQuotes:'Python'}, {...good.u1,evidenceQuotes:['1','2','3','4']},
   {...good.u1,status:'missing'}, {...good.u1,evidenceQuotes:[42]}, {...good.u1,why:null}
 ])assert.equal(S.decodeMatch(JSON.stringify({...good,u1:bad}),criteria).error.reason,'invalid_match_row');
});

test('verifier coverage is exact per ambiguous source ID and never treats explicit evidence gaps as omitted requirements',()=>{
 const units=[{id:'u1',priority:'essential'},{id:'u2'},{id:'u3',priority:'preferred'}], rows=[{id:'u1'},{id:'u3'}];
 const schema=S.verifyFormat(rows,units);checkSchema(schema);
 assert.deepEqual(schema.json_schema.schema.properties.coverageAudit.required,['u2']);
 const good={coverageAudit:{u2:'confirmed'},rows:{u1:{status:'missing',why:'No evidence'},u3:{status:'missing',why:'No evidence'}}};
 const accepted=S.decodeVerify(JSON.stringify(good),rows,units);
 assert.equal(accepted.error,null);assert.equal(accepted.data.coverage,'complete');
 const dispute={...good,coverageAudit:{u2:'disputed'}};
 const decoded=S.decodeVerify(JSON.stringify(dispute),rows,units);assert.equal(decoded.error,null);
 assert.equal(F.verificationFailure(decoded.data,rows,units).reason,'coverage_disputed');
 for(const invalid of [{},{u1:'disputed',u2:'confirmed'},{u2:'confirmed',u3:'disputed'},{u2:'confirmed',invented:'disputed'}]){
   assert.equal(S.decodeVerify(JSON.stringify({...good,coverageAudit:invalid}),rows,units).error.reason,'key_set_mismatch');
 }
 assert.equal(S.decodeVerify(JSON.stringify({...good,coverageAudit:{u2:'missing'}}),rows,units).error.reason,'invalid_coverage_verdict');
 assert.equal(S.decodeVerify(JSON.stringify({...good,rows:{u1:good.rows.u1}}),rows,units).error.reason,'key_set_mismatch');
 assert.equal(S.decodeVerify(JSON.stringify({...good,rows:{...good.rows,u1:{...good.rows.u1,status:'excellent'}}}),rows,units).error.reason,'invalid_verdict_row');
 const explicit=units.filter(u=>u.priority);
 assert.deepEqual(S.verifyFormat(rows,explicit).json_schema.schema.required,['rows']);
 assert.equal(S.decodeVerify(JSON.stringify({rows:good.rows}),rows,explicit).data.coverage,'complete');
 assert.equal(S.decodeVerify(JSON.stringify(good),rows,explicit).error.reason,'key_set_mismatch');
});
test('39-unit regression: 15 explicit missing or partial criteria are valid evidence outcomes, not coverage disagreements',()=>{
 const units=Array.from({length:39},(_,i)=>({id:'u'+(i+1),priority:i>=5&&i<=21?'essential':i===22?'preferred':null}));
 const criteria=units.filter(u=>u.priority);
 const disputed=[6,7,8,9,10,11,12,13,14,15,16,17,19,20,21].map(n=>'u'+n);
 const audit=Object.fromEntries(units.filter(u=>!u.priority).map(u=>[u.id,'confirmed']));
 const rows=Object.fromEntries(criteria.map(u=>[u.id,{status:disputed.includes(u.id)?'missing':'partial',why:'Fixture evidence verdict'}]));
 const decoded=S.decodeVerify(JSON.stringify({coverageAudit:audit,rows}),criteria,units);
 assert.equal(decoded.error,null);assert.equal(decoded.data.coverage,'complete');
 assert.equal(decoded.data.rows.filter(row=>row.status==='missing').length,15);
 assert.equal(F.verificationFailure(decoded.data,criteria,units),null);
 for(const id of disputed)assert(!Object.hasOwn(audit,id));
 assert.equal(S.decodeVerify(JSON.stringify({coverageAudit:{...audit,...Object.fromEntries(disputed.map(id=>[id,'disputed']))},rows}),criteria,units).error.reason,'key_set_mismatch');
 const excluded={...audit,u24:'disputed'};
 const omission=S.decodeVerify(JSON.stringify({coverageAudit:excluded,rows}),criteria,units);
 assert.equal(F.verificationFailure(omission.data,criteria,units).reason,'coverage_disputed');
});
test('schema-valid model output cannot award denied, unquoted, unrelated or downgraded experience',()=>{
 const jd='Required: Python; SQL; RAG. Preferred: Terraform';
 const units=F.unitsFor(jd), coding=Object.fromEntries(units.map(u=>[u.id,u.priority+'_technical']));
 const inventory=F.validateInventory(S.decodeInventory(JSON.stringify(coding),units).data,units,jd);
 const resume='Built Python transformations. Wrote NoSQL integrations. No experience with RAG or Terraform.';
 const fake=Object.fromEntries(inventory.criteria.map(c=>[c.id,{status:'supported',evidenceQuotes:[c.source==='Python'?'Built Python transformations':c.source==='SQL'?'Wrote NoSQL integrations':c.source==='RAG'?'RAG':'Terraform'],why:'model asserted',next:'prepare'}]));
 const rows=F.validateRows(S.decodeMatch(JSON.stringify(fake),inventory.criteria).data,inventory.criteria,resume);
 const complete={rows:Object.fromEntries(rows.map(r=>[r.id,{status:'supported',why:'model asserted'}]))};
 const verified=F.verifyRows(S.decodeVerify(JSON.stringify(complete),rows,units).data,rows);
 const result=F.finalizeMatch(inventory,rows.map(r=>verified.get(r.id)));
 assert.equal(result.requirements.find(r=>r.source==='Python').status,'supported');
 for(const term of ['SQL','RAG','Terraform'])assert.equal(result.requirements.find(r=>r.source===term).status,'unverified',term);
 assert.equal(result.matchScore,29); // same weighting, no unverified credit
});
