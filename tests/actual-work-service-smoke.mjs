import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {calculateActualWork,actualWorkCsv} from '../shared/actual-work.mjs';
import {actualCapacityDefinition,actualFixtureCapacity} from './support/actual-work-test.mjs';
process.env.APP_MODE='production';process.env.VITE_APP_MODE='production';process.env.ALLOW_TEST_FALLBACK='false';process.env.VITE_ALLOW_TEST_FALLBACK='false';
const values=new Map(),local=[];globalThis.sessionStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};globalThis.localStorage=Object.fromEntries(['getItem','setItem','removeItem','clear'].map(k=>[k,()=>{local.push(k);throw Error('No fallback');}]));globalThis.window={localStorage,location:{pathname:'/reports/actual-utilization',href:'/reports/actual-utilization'},dispatchEvent:()=>true};
const {actualWorkService:s,captureActualContext:capture}=await import('../src/services/actualWork.ts');
const {describeEmployeeActual,employeeActualGaps}=await import('../src/services/employeeActual.ts');
const {EmployeeActualEvidence}=await import('../src/components/EmployeeActualEvidence.tsx');
const scope={organizationId:'synthetic-org',legalEntityId:'synthetic-legal'},user={id:'synthetic-user',employeeId:'synthetic-code',role:'Admin',permissionRole:'Admin',permissions:['employees.view','reports.view_utilization','reports.export','employee_workspace.view','timesheets.submit','projects.view']},day='2026-10-24',worker={id:'synthetic-worker',code:'SYN-WORKER',name:'Synthetic worker',status:'Active'},capacity=actualFixtureCapacity(day),result={...calculateActualWork({employeeId:worker.id,startsOn:day,endsOn:day,capacity,rows:[{date:day,status:'Approved',hoursExact:'2',disposition:'included'}]}),sourceToken:randomBytes(32).toString('hex'),observedAt:day+'T12:00:00Z',sourceRefs:{capacityToken:capacity.sourceToken,headerCount:1,entryCount:1,submissionCount:1,decisionCount:1}},selection={employeeId:worker.id,startsOn:day,endsOn:day},key='11111111-1111-4111-8111-111111111111',ownKey=randomBytes(32).toString('hex'),base={...scope,contractVersion:'actual-work/1',ownerKey:null,worker,result};
const csv=actualWorkCsv(scope,result),evidence={id:'22222222-2222-4222-8222-222222222222',sequence:1,requestId:key,createdAt:day+'T12:00:00Z',activeRole:'Admin',source:'Web',reason:'Synthetic retained actual',result,artifact:{fileName:'actual-work-22222222-2222-4222-8222-222222222222.csv',sha256:createHash('sha256').update(csv).digest('hex'),bytes:Buffer.byteLength(csv)}},ack={...scope,contractVersion:'actual-work/1',ownerKey:null,employeeId:worker.id,evidence,csv,replayed:false};
let raw=base,status=200,calls=[],gate=null;globalThis.fetch=async(url,init={})=>{calls.push({url,...init});const body=raw,code=status,wait=gate;if(wait)await wait.promise;return new Response(JSON.stringify(body),{status:code,headers:{'Content-Type':'application/json'}});};const reset=()=>{values.clear();values.set('workos_session',JSON.stringify(user));values.set('workos_organization_scope',JSON.stringify(scope));values.set('workos_api_token','synthetic-original');calls=[];raw=base;status=200;gate=null;};
reset();assert.equal((await s.period(selection,capture('report'))).result.percentage.displayPercent,'25');assert.equal(calls.length,1);assert.equal(calls[0].headers.Authorization,'Bearer synthetic-original');assert.equal(calls[0].headers['X-Legal-Entity-Id'],scope.legalEntityId);assert.match(calls[0].url,/\/actual-work\/workers\/synthetic-worker\/period\?/);raw={...base,ownerKey:ownKey};await s.period({...selection,expectedOwnerKey:ownKey,expectedCapacityToken:capacity.sourceToken},capture('own'));assert.match(calls.at(-1).url,/\/my-actual-work\/period\?/);assert(!calls.at(-1).url.includes('employeeId='));
for(const bad of[{...base,legalEntityId:'other'},{...base,result:{...result,includedHoursExact:'99'}},{...base,result:{...result,percentage:{...result.percentage,displayPercent:'100'}}},{...base,result:{...result,capacity:{...capacity,sourceToken:randomBytes(32).toString('hex')}}},{...base,worker:{...worker,id:'other'}},{...base,result:{...result,controls:{...result.controls,hoursByStatus:{...result.controls.hoursByStatus,Approved:'8'}}}}]){raw=bad;await assert.rejects(s.period(selection,capture('report')));}
raw={...base,ownerKey:ownKey};await assert.rejects(s.period({...selection,expectedOwnerKey:randomBytes(32).toString('hex')},capture('own')),{status:409});
raw={...scope,contractVersion:'actual-work/1',ownerKey:null,workers:[worker],nextAfter:null};assert.equal((await s.workers(null,capture('report'))).workers[0].id,worker.id);raw={...raw,nextAfter:worker.id};await assert.rejects(s.workers(null,capture('report')),{status:503});
raw=ack;let saved=await s.retain(selection,result.sourceToken,key,evidence.reason,capture('report'));assert.equal(saved.csv,csv);assert.deepEqual(JSON.parse(calls.at(-1).body),{startsOn:day,endsOn:day,expectedSourceToken:result.sourceToken,requestId:key,reason:evidence.reason});for(const patch of[{csv:csv+'changed'},{evidence:{...evidence,requestId:'33333333-3333-4333-8333-333333333333'}},{evidence:{...evidence,artifact:{...evidence.artifact,sha256:randomBytes(32).toString('hex')}}},{evidence:{...evidence,result:{...result,sourceToken:randomBytes(32).toString('hex')}}}]){raw={...ack,...patch};await assert.rejects(s.retain(selection,result.sourceToken,key,evidence.reason,capture('report')),{status:503});}
raw={...scope,contractVersion:'actual-work/1',ownerKey:null,employeeId:worker.id,startsOn:day,endsOn:day,evidence:[evidence],nextBefore:null};assert.equal((await s.history(selection,null,capture('report'))).evidence[0].result.percentage.displayPercent,'25');raw={...raw,evidence:[evidence,evidence]};await assert.rejects(s.history(selection,null,capture('report')),{status:503});raw={...ack,replayed:true};assert.equal((await s.artifact(selection,evidence,capture('report'))).csv,csv);
for(const change of[()=>values.set('workos_api_token','changed'),()=>values.set('workos_session',JSON.stringify({...user,permissions:[]})),()=>values.set('workos_organization_scope',JSON.stringify({...scope,legalEntityId:'other'}))]){reset();const c=capture('report');change();await assert.rejects(s.period(selection,c),{status:403});await assert.rejects(s.retain(selection,result.sourceToken,key,evidence.reason,c),{status:403});assert.equal(calls.length,0);}
reset();values.set('workos_session',JSON.stringify({...user,permissions:user.permissions.filter(p=>p!=='reports.export')}));await assert.rejects(s.retain(selection,result.sourceToken,key,evidence.reason,capture('report')),{status:403});assert.equal(calls.length,0);
for(const code of[200,401]){reset();status=code;let release;gate={promise:new Promise(r=>release=r)};const out=s.period(selection,capture('report')).then(v=>({v}),error=>({error}));await new Promise(r=>setTimeout(r,0));values.set('workos_api_token','replacement');values.set('workos_organization_scope',JSON.stringify({...scope,legalEntityId:'other'}));release();assert((await out).error);assert.equal(values.get('workos_api_token'),'replacement');assert.equal(calls.length,1);}
for(const code of[400,409,422,503]){reset();status=code;await assert.rejects(s.period(selection,capture('report')),{status:code});assert.equal(calls.length,1);}

reset();
const startsOn='2026-10-18',weeklyCapacity=actualFixtureCapacity(day,{},startsOn);
const marks=[{date:day,status:'Approved',hoursExact:'14',disposition:'included'}];
const weekly=(rows,capacity=weeklyCapacity)=>({...calculateActualWork({employeeId:worker.id,startsOn,endsOn:day,capacity,rows}),
  sourceToken:result.sourceToken,observedAt:result.observedAt,sourceRefs:{...result.sourceRefs,entryCount:rows.length,capacityToken:capacity.sourceToken}});
const latest={...scope,contractVersion:'actual-work/1',ownerKey:ownKey,asOfDate:day,period:{worker,result:weekly(marks)}};
const display=async result=>{
  raw={...latest,period:{worker,result}};
  const data=await s.latest(capture('own'));
  const summary=describeEmployeeActual({status:'ready',data},worker.id);
  const html=renderToStaticMarkup(createElement(EmployeeActualEvidence,{result:summary.result}));
  const rows=Object.fromEntries(Array.from(html.matchAll(/<dt>([^<]+)<\/dt><dd[^>]*>([^<]+)<\/dd>/g),m=>[m[1],m[2]]));
  return {rows,html,value:summary.value};
};
const excluded={...marks[0],disposition:'excluded',hoursExact:'24'};
const included={...marks[0],hoursExact:'16'};
const regularWeek=actualFixtureCapacity(day,{profiles:[{id:key,effectiveFrom:startsOn,
  definition:{...actualCapacityDefinition,calendarOverrideId:null,fullTimeWeeklyHoursExact:'40',
    hoursByWeekdayExact:['0','8','8','8','8','8','0']}}]},startsOn);
const mixed=weekly([included,excluded],regularWeek);
const classified=await display(mixed);
assert.equal(classified.value,'40%');
assert.deepEqual(classified.rows,{'Total approved':'40h','Included in utilization':'16h','Excluded by category':'24h','Eligible capacity':'40h'});
assert.match(classified.html,/Billable time is tracked separately/);
const allExcluded=await display(weekly([excluded],regularWeek));
assert.equal(allExcluded.value,'0%');
assert.equal(allExcluded.rows['Included in utilization'],'0h');
assert.equal(allExcluded.rows['Excluded by category'],'24h');
const partial=await display(weekly([included,excluded,{...marks[0],disposition:'unresolved',hoursExact:'0.25',reason:'APPROVED_CATEGORY_UNMAPPED'}],regularWeek));
assert.equal(partial.value,'Unavailable');
assert.deepEqual(partial.rows,{'Total approved':'40.25h','Confirmed included':'16h','Excluded by category':'24h','Needs verification':'0.25h','Eligible capacity':'40h'});
assert.doesNotMatch(partial.html,/APPROVED_|Billable time/);
const limited=await display({...mixed,...calculateActualWork({employeeId:worker.id,startsOn,endsOn:day,capacity:regularWeek,rows:[],sourceLimited:true})});
assert.deepEqual(limited.rows,{'Eligible capacity':'40h'});
assert.equal(limited.value,'Unavailable');
await assert.rejects(display({...mixed,controls:{...mixed.controls,knownExcludedHoursExact:'23'}}));
raw=latest;
const measured=await s.latest(capture('own'));
assert.equal(calls.at(-1).url,'/api/v1/my-actual-work/latest');
assert.equal(describeEmployeeActual({status:'ready',data:measured},worker.id).value,'25%');
assert.equal(describeEmployeeActual({status:'ready',data:measured},'another-worker').value,'Unavailable');
assert.deepEqual(employeeActualGaps(measured.period.result),[]);
const noProfile=actualFixtureCapacity(day,{profiles:[]},startsOn);
const unclassified=[{...marks[0],disposition:'unresolved',reason:'APPROVED_CATEGORY_UNMAPPED'}];
raw={...latest,period:{worker,result:weekly(unclassified,noProfile)}};
const missing=await s.latest(capture('own'));
const summary=describeEmployeeActual({status:'ready',data:missing},worker.id);
assert.equal(summary.value,'Unavailable');
assert.equal(summary.result.includedHoursExact,null);
assert.equal(summary.result.eligibleAvailableHoursExact,null);
assert.deepEqual(employeeActualGaps(summary.result),[
  'Some approved work has no recorded category.',
  'Your capacity profile does not cover every day of this week.',
]);
assert.equal(describeEmployeeActual({status:'ready',data:missing},'another-worker').result,null);
assert.equal(describeEmployeeActual({status:'unavailable'},worker.id).result,null);
const categoryOnly=weekly(unclassified);
assert.equal(categoryOnly.eligibleAvailableHoursExact,'56');
assert.deepEqual(employeeActualGaps(categoryOnly),['Some approved work has no recorded category.']);
const calendarGap=weekly(marks,actualFixtureCapacity(day,{calendars:[]},startsOn));
assert.deepEqual(employeeActualGaps(calendarGap),['Your eligible capacity could not be verified for the full week.']);
for(const reason of ['APPROVAL_EVIDENCE_UNAVAILABLE','APPROVED_WORK_EVIDENCE_MISMATCH']){
  assert.match(employeeActualGaps(weekly([{...unclassified[0],reason}]))[0],/approval records/);
}
assert.deepEqual(employeeActualGaps({...summary.result,reasonCodes:['UNKNOWN_DIAGNOSTIC']}),
  ['The records for this week could not be verified.']);
raw={...latest,period:{worker,result:weekly([{...marks[0],disposition:'excluded'}])}};
assert.deepEqual(employeeActualGaps(raw.period.result),[]);
assert.equal(describeEmployeeActual({status:'ready',data:await s.latest(capture('own'))},worker.id).value,'0%');
const ineligible=actualFixtureCapacity(day,{profiles:[{id:key,effectiveFrom:startsOn,
  definition:{...actualCapacityDefinition,calendarOverrideId:null,utilizationEligible:false}}]},startsOn);
raw={...latest,period:{worker,result:weekly(marks,ineligible)}};
assert.deepEqual(employeeActualGaps(raw.period.result),[]);
assert.equal(describeEmployeeActual({status:'ready',data:await s.latest(capture('own'))},worker.id).value,'Not applicable');
raw={...latest,period:null};
assert.equal((await s.latest(capture('own'))).period,null);
assert.match(describeEmployeeActual({status:'ready',data:await s.latest(capture('own'))},worker.id).detail,/No approved work week/);
for(const response of [{...latest,asOfDate:'2026-10-23'},{...latest,period:{worker,result}}, {...latest,legalEntityId:'other'}]){
  raw=response;
  await assert.rejects(s.latest(capture('own')));
}
await assert.rejects(s.latest(capture('report')));
assert.deepEqual(local,[]);
console.log('Actual-work production scoped own/report, latest approved week and zero/empty presentation, retained CSV and history, scope and late-read contracts passed.');
