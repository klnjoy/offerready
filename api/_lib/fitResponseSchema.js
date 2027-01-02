'use strict';
// The server, never the model, owns the set of source/criterion IDs. Use
// OpenAI strict JSON schemas with required ID-keyed properties rather than
// a free-form list that can contain missing, duplicate or invented IDs.
// All decoders still check the raw JSON and business invariants locally.
const DIMENSIONS=['technical','behavioral','architecture','domain'];
const PRIORITIES=['essential','preferred'];
const STATUS=['supported','partial','missing'];
const labels = priority => DIMENSIONS.map(d=>priority+'_'+d);
const allowed = unit => unit.priority ? labels(unit.priority) : ['context',...PRIORITIES.flatMap(labels)];
const object = properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const string = {type:'string'};
const enumString = values=>({type:'string',enum:values});
const ref = name=>({$ref:'#/$defs/'+name});
const ids = units=>units.map(unit=>unit.id);
const keyed = (units,entry)=>object(Object.fromEntries(units.map(unit=>[unit.id,entry(unit)])));
const format = (name,schema)=>({type:'json_schema',json_schema:{name,strict:true,schema}});

function inventoryFormat(units) {
  // Reuse three enum definitions so even the maximum 100 units have a
  // compact schema with no per-unit enum expansion.
  return format('fit_inventory_ids_v1',{
    ...keyed(units,u=>ref(u.priority||'unheaded')),
    $defs:{essential:enumString(labels('essential')),preferred:enumString(labels('preferred')),unheaded:enumString(['context',...PRIORITIES.flatMap(labels)])}
  });
}
// The independent, résumé-blind audit may identify an actual source
// parsing/priority error even for explicitly headed units. The evidence
// reviewer cannot confuse a missing skill with a missing requirement.
function auditFormat(units) {
  return format('fit_source_audit_ids_v1',{
    ...keyed(units,u=>ref(u.priority||'unheaded')),
    $defs:{
      essential:enumString([...labels('essential'),'source_disputed']),
      preferred:enumString([...labels('preferred'),'source_disputed']),
      unheaded:enumString(['context',...PRIORITIES.flatMap(labels)])
    }
  });
}
function matchFormat(criteria) {
  return format('fit_evidence_ids_v1',{
    ...keyed(criteria,()=>ref('match')),
    $defs:{match:object({status:enumString(STATUS),evidenceQuotes:{type:'array',items:string},why:string,next:string})}
  });
}
// Explicit required/preferred units are already enforced by inventoryFormat,
// decodeInventory and validateInventory. A missing résumé skill is a row
// verdict, never a reason to dispute the employer's explicit requirement.
// Review every ambiguous source ID separately; no free-form dispute list.
const ambiguousUnits = units => units.filter(u=>!u.priority);
function verifyFormat(rows,units) {
  const ambiguous=ambiguousUnits(units);
  return format('fit_verifier_ids_v2',{
    ...object({...(ambiguous.length?{coverageAudit:keyed(ambiguous,()=>ref('coverageVerdict'))}:{}),rows:keyed(rows,()=>ref('verdict'))}),
    $defs:{verdict:object({status:enumString(STATUS),why:string}),...(ambiguous.length?{coverageVerdict:enumString(['confirmed','disputed'])}:{})}
  });
}

const failure=(reason,detail={})=>({data:null,error:{reason,...detail}});
const success=data=>({data,error:null});
const record=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
function parse(raw) {
  if(typeof raw!=='string'||raw.length>300000)return failure('invalid_json');
  let parsed;
  try{parsed=JSON.parse(raw);}catch(_){return failure('invalid_json');}
  // JSON.parse silently accepts duplicate property names. After the syntax
  // check, scan individual string/structural tokens and reject any repeated
  // object key (including escaped spellings). Never log raw text or keys.
  const token=/"(?:\\[\s\S]|[^"\\])*"|[{}\[\],:]/g;
  const stack=[], keyEnd=/\s*:/y;
  let m;
  while((m=token.exec(raw))){
    if(m[0]==='{')stack.push(new Set());
    else if(m[0]==='[')stack.push(null);
    else if(m[0]==='}'||m[0]===']')stack.pop();
    else if(m[0][0]==='"'&&stack.at(-1) instanceof Set){
      keyEnd.lastIndex=token.lastIndex;
      if(keyEnd.test(raw)){
        const key=JSON.parse(m[0]), seen=stack.at(-1);
        if(seen.has(key))return failure('duplicate_json_key');
        seen.add(key);
      }
    }
  }
  return success(parsed);
}
function exactKeys(value,expected) {
  if(!record(value))return failure('expected_object');
  const set=new Set(expected),keys=Object.keys(value);
  const missing=expected.filter(k=>!Object.hasOwn(value,k));
  const extras=keys.filter(k=>!set.has(k)).length;
  if(missing.length||extras)return failure('key_set_mismatch',{expectedCount:expected.length,receivedCount:keys.length,missingIds:missing.filter(id=>/^u\d+$/.test(id)),unexpectedCount:extras});
  return success(value);
}
function decodeInventory(raw,units,{sourceAudit=false}={}) {
  const p=parse(raw);if(p.error)return p;
  const map=exactKeys(p.data,ids(units));if(map.error)return map;
  const entries=[],sourceDisputes=[];
  for(const unit of units){
    const value=map.data[unit.id];
    if(sourceAudit&&unit.priority&&value==='source_disputed'){sourceDisputes.push(unit.id);continue;}
    if(!allowed(unit).includes(value))return failure('invalid_classification',{unitId:unit.id});
    if(value==='context')entries.push({id:unit.id,disposition:'context'});
    else{
      const [importance,dimension]=value.split('_');
      entries.push({id:unit.id,disposition:'requirement',importance,dimension});
    }
  }
  if(sourceDisputes.length)return failure('source_priority_disputed',{disputedIds:sourceDisputes,reportedCount:sourceDisputes.length});
  return success({units:entries});
}
function decodeMatch(raw,criteria) {
  const p=parse(raw);if(p.error)return p;
  const map=exactKeys(p.data,ids(criteria));if(map.error)return map;
  const rows=[];
  for(const unit of criteria){
    const row=map.data[unit.id];
    if(exactKeys(row,['status','evidenceQuotes','why','next']).error||!STATUS.includes(row.status)||
      !Array.isArray(row.evidenceQuotes)||row.evidenceQuotes.length>3||row.evidenceQuotes.some(q=>typeof q!=='string')||
      typeof row.why!=='string'||typeof row.next!=='string'||
      (row.status==='missing'&&row.evidenceQuotes.length!==0))return failure('invalid_match_row',{unitId:unit.id});
    rows.push({id:unit.id,...row});
  }
  return success({rows});
}
function decodeVerify(raw,rows,units) {
  const p=parse(raw);if(p.error)return p;
  const ambiguous=ambiguousUnits(units);
  const root=exactKeys(p.data,ambiguous.length?['coverageAudit','rows']:['rows']);if(root.error)return root;
  const r=root.data,disputedUnitIds=[];
  if(ambiguous.length){
    const audit=exactKeys(r.coverageAudit,ids(ambiguous));if(audit.error)return audit;
    for(const unit of ambiguous){
      const verdict=audit.data[unit.id];
      if(verdict!=='confirmed'&&verdict!=='disputed')return failure('invalid_coverage_verdict',{unitId:unit.id});
      if(verdict==='disputed')disputedUnitIds.push(unit.id);
    }
  }
  const map=exactKeys(r.rows,ids(rows));if(map.error)return map;
  const verdicts=[];
  for(const unit of rows){
    const row=map.data[unit.id];
    if(exactKeys(row,['status','why']).error||!STATUS.includes(row.status)||typeof row.why!=='string')return failure('invalid_verdict_row',{unitId:unit.id});
    verdicts.push({id:unit.id,...row});
  }
  return success({coverage:disputedUnitIds.length?'incomplete':'complete',disputedUnitIds,rows:verdicts});
}

module.exports={inventoryFormat,auditFormat,matchFormat,verifyFormat,decodeInventory,decodeMatch,decodeVerify};
