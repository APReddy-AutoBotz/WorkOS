import {verifyRiskNoticePolicy} from './fixed-fee-risk-policy-journey.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {addUtcDays} from './commercial-amendments-test.mjs';
import {adoptHourlyRate} from './adopt-hourly-rate.mjs';
import {commercialFixture} from './commercial-drafting-test.mjs';
import {assertManagedServiceAudit,refuseManagedServiceAudit} from './managed-service-audit-test.mjs';

export async function verifyServiceMargin({pool,request,post,capture,review,receipt,accepted,base,identities,today,end,engagement,workerId}) {
  await verifyRiskNoticePolicy({pool,request,identities,engagement,today,model:'managed_service'});
  const path='/engagements/'+engagement.id+'/service-period-margin';
  const monthStart=today.slice(0,7)+'-01',query=path+'?monthStart='+monthStart;
  const read=async(suffix='')=>{const r=await request(query+suffix);assert.equal(r.status,200,JSON.stringify(r.body));return r.body;};
  const retainBody=expectedToken=>({monthStart,expectedToken});
  const retain=token=>post(path,retainBody(token));
  const verifyAudit=(type,id,action,oldValue,newValue)=>assertManagedServiceAudit(
    pool,commercialFixture,identities.manager,type,id,action,oldValue,newValue);
  assert.equal((await request(query)).status,403);
  const grants=['commercial.service_margin.view','commercial.service_margin.record','commercial.service_cost.view','commercial.service_cost.record',
    'commercial.cost_candidates.manage','commercial.cost_candidates.view','commercial.cost_approvals.decide','commercial.service_units.issue','approvals.view'];
  for (const role of ['Admin','Employee']) await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    select $1,k,true from unnest($2::text[]) k on conflict(role_name,permission_key) do update set enabled=true`,[role,grants]);
  assert.equal((await request(query,{identity:identities.reader})).status,403);
  assert.equal((await request(path+'?monthStart=2200-01-01')).status,404);
  const portfolio='/service-margin-portfolio?monthStart='+monthStart+'&thresholdPercent=45';
  const currentRow=async()=>{const r=await request(portfolio);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.items.find(row=>row.id===engagement.id);};
  assert.equal((await currentRow()).status,'Unretained');
  const basePortfolio=portfolio+'&currencyView=base';
  const withoutNative=await request(basePortfolio);
  assert.equal(withoutNative.status,200,JSON.stringify(withoutNative.body));
  assert.equal(withoutNative.response.headers.get('cache-control'),'no-store');
  assert.deepEqual(withoutNative.body.baseCurrency,{coverage:{visible:1,unretained:1,unconverted:0,incomplete:0,complete:0},totals:[]});
  assert.equal(withoutNative.body.items[0].base,null);
  assert.equal((await request(basePortfolio,{identity:identities.reader})).status,403);
  assert.equal((await request(portfolio,{identity:identities.reader})).status,403);
  const initial=await read();
  assert.equal(initial.report.margin,null);
  assert.equal(initial.report.missingCosts,1);
  assert.equal(initial.report.verifiedEntries,2);
  assert.equal(initial.report.approvedEntries,3);
  await refuseManagedServiceAudit(pool,'Service Period Margin','version',()=>request(path,{method:'POST',body:retainBody(initial.token)}),{status:409});
  assert.equal((await pool.query('select from commercial_service_margin_versions')).rowCount,0);
  assert.equal((await pool.query("select from audit_logs where entity_type='Service Period Margin'")).rowCount,0);
  const v1=await retain(initial.token);assert.equal(v1.version,1);
  const {rows:[prior]}=await pool.query('select id,operation_id from commercial_service_margin_versions where version=1');
  const firstMargin=await verifyAudit('Service Period Margin',prior.id,'Retain Margin',null,{engagementId:engagement.id,monthStart,version:1});
  assert.equal(firstMargin.operation_id,prior.operation_id);
  assert.equal((await currentRow()).status,'Unavailable');
  const other=await capture('CALL','OPS-43','0.75');
  const secondReview=await review(other.id,'Accepted');
  const rate=await adoptHourlyRate({request,ids:identities,workerId,today,end,currency:'GBP'},'cost','12.3456');
  const costPath=id=>base+'/'+id+'/effort-cost';
  const costBody=reviewId=>({reviewId,adoptionId:rate.id});
  await refuseManagedServiceAudit(pool,'Managed Service Effort Cost','adoptionId',()=>request(costPath(receipt.id),{
    method:'POST',body:costBody(accepted.id),
  }));
  assert.equal((await pool.query('select from commercial_service_effort_costs')).rowCount,0);
  assert.equal((await pool.query("select from audit_logs where entity_type='Managed Service Effort Cost'")).rowCount,0);
  for (const [source,decision] of [[receipt,accepted],[other,secondReview]]) {
    const {snapshot}=await post(costPath(source.id),costBody(decision.id));
    const audit=await verifyAudit('Managed Service Effort Cost',snapshot.id,'Recorded',null,
      {costId:snapshot.id,evidenceId:source.id,adoptionId:rate.id});
    assert.deepEqual((await pool.query(`select review_id,operation_id from commercial_service_effort_costs where id=$1`,[snapshot.id])).rows[0],
      {review_id:decision.id,operation_id:audit.operation_id});
    assert.equal((await post(costPath(source.id),costBody(decision.id))).snapshot.id,snapshot.id);
  }
  const costsOnly=(await read()).report;
  assert.deepEqual([costsOnly.margin,costsOnly.marginPercent],['-55.5552',null]);
  const billPath=id=>base+'/'+id+'/billing';
  const billBody=reviewId=>({reviewId,reason:'Register synthetic verified delivery'});
  await refuseManagedServiceAudit(pool,'Billing Eligibility Event','itemId',()=>request(billPath(receipt.id),{
    method:'POST',body:billBody(accepted.id),
  }));
  assert.equal((await request(billPath(receipt.id))).body.receipt,null);
  assert.equal((await pool.query("select from billing_eligibility_events where source_type='MANAGED_SERVICE_UNIT'")).rowCount,0);
  assert.equal((await pool.query("select from audit_logs where action='Issue Service Unit Charge'")).rowCount,0);
  for (const [source,decision] of [[receipt,accepted],[other,secondReview]]) {
    const issued=await post(billPath(source.id),billBody(decision.id));
    assert.equal((await post(billPath(source.id),billBody(decision.id))).receipt.itemId,issued.receipt.itemId);
  }
  assert.equal((await request(path,{method:'POST',body:{monthStart,expectedToken:initial.token}})).status,409);
  const preview=await read(),p=preview.report;
  assert.deepEqual([p.approvedHours,p.verifiedEntries,p.billable,p.retainedCost,p.margin,p.marginPercent],
    ['4.5',3,'100','55.5552','44.4448','44.44']);
  await refuseManagedServiceAudit(pool,'Service Period Margin','id',()=>request(path,{method:'POST',body:retainBody(preview.token)}),
    {status:409,prior:true});
  assert.equal((await pool.query('select from commercial_service_margin_versions where version=2')).rowCount,0);
  assert.equal((await pool.query("select from audit_logs where entity_type='Service Period Margin'")).rowCount,1);
  const [a,b]=await Promise.all([retain(preview.token),retain(preview.token)]);
  assert.equal(a.version,2);assert.deepEqual(a,b);
  const {rows:[saved]}=await pool.query('select id,operation_id from commercial_service_margin_versions where version=2');
  const margin=await verifyAudit('Service Period Margin',saved.id,'Retain Margin',
    {id:prior.id,engagementId:engagement.id,monthStart,version:1},{engagementId:engagement.id,monthStart,version:2});
  assert.equal(margin.operation_id,saved.operation_id);
  const retained=await read('&version=1&monthEnd=true');
  assert.deepEqual(retained.report,v1.report);
  assert.equal(retained.monthEndAssessment.status,'Open');
  assert.equal(retained.monthEndAssessment.thresholdPercent,null);
  for (const [version,threshold,status] of [[1,'90','Unavailable'],[2,'44.45','Below'],[2,'44.44','AtOrAbove'],[2,'-2.5','AtOrAbove']]) {
    assert.deepEqual((await read('&version='+version+'&thresholdPercent='+threshold)).thresholdComparison,{thresholdPercent:threshold,status});
  }
  assert.equal((await request(query+'&thresholdPercent=50')).status,400);
  assert.equal((await request(query+'&version=2&thresholdPercent=44.444')).status,400);
  assert.deepEqual((await read()).report,p);
  const row=await currentRow();
  assert.deepEqual([row.version,row.percent,row.status],[2,'44.44','Below']);
  assert.ok(!(await request(portfolio+'&after='+encodeURIComponent(row.id))).body.items.some(item=>item.id===row.id));
  assert.equal((await pool.query('select count(*)::int n from commercial_service_margin_versions')).rows[0].n,2);
  await verifyServiceMarginBase({pool,request,engagement,monthStart,identities,native:p,basePortfolio});
  await assert.rejects(pool.query('delete from commercial_service_margin_versions'));
  await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.cost_candidates.view'");
  assert.equal((await request(portfolio)).status,403);
  assert.equal((await request(basePortfolio)).status,403);
  assert.equal((await request(query+'&version=1&thresholdPercent=50')).status,403);
}


async function verifyServiceMarginBase({pool,request,engagement,monthStart,identities,native,basePortfolio}) {
  const portfolio=async(suffix='')=>{
    const response=await request(basePortfolio+suffix);
    assert.equal(response.status,200,JSON.stringify(response.body));return response.body;
  };
  const unconverted=await portfolio();
  assert.deepEqual(unconverted.baseCurrency,{coverage:{visible:1,unretained:0,unconverted:1,incomplete:0,complete:0},totals:[]});
  assert.equal(unconverted.items[0].base,null);
  const base='/engagements/'+engagement.id+'/service-period-margin/'+monthStart+'/versions/';
  const path=version=>base+version+'/base-currency';
  const inspect=async (version,revision)=> {
    const response=await request(path(version)+(revision?'?revision='+revision:''));
    assert.equal(response.status,200,JSON.stringify(response.body));
    return response.body;
  };
  const write=(version,body)=>request(path(version),{method:'POST',body});
  const initial=await inspect(2);
  assert.equal(initial.latestRevision,0);
  assert.equal(initial.nativeCurrency,'GBP');
  const sourceDate=initial.retainedAt.slice(0,10);
  const [year,month]=monthStart.split('-').map(Number);
  const monthEnd=new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
  assert.equal(initial.rateDate,sourceDate < monthEnd ? sourceDate : monthEnd);
  assert.equal(initial.offer.baseCurrency,'USD');
  assert.equal(initial.offer.rate,null);
  assert.equal((await request(path(2),{identity:identities.reader})).status,403);
  assert.equal((await request(path(3))).status,404);
  assert.equal((await request(path(2),{scope:{...commercialFixture,legalEntityId:'synthetic-foreign'}})).status,403);
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','settings.manage',true) on conflict(role_name,permission_key) do update set enabled=true");
  const setRate=async(rate,rateOn,expectedId=null)=>{
    const r=await request('/api/organization-setup/exchange-rates',{method:'PUT',body:{fromCurrency:'GBP',rateOn,expectedId,rate,
      requestId:randomUUID(),sourceReference:'Synthetic managed-service rate bulletin',reason:'Synthetic finance translation rate'}});
    assert.equal(r.status,201,JSON.stringify(r.body));
    return r.body.rate;
  };
  const wrong=await setRate('0.9',addUtcDays(initial.rateDate,-1));
  const command={requestId:randomUUID(),profileId:initial.offer.profileId,rateId:wrong.id,previousId:null,precision:2,rounding:'HALF_EVEN',
    reason:'Retain synthetic base figures'};
  assert.equal((await write(2,command)).status,409);
  assert.equal((await write(2,{...command,rateId:null})).status,409);
  const exact=await setRate('1.25',initial.rateDate);
  const save={...command,rateId:exact.id};
  assert.equal((await write(2,{...save,profileId:randomUUID()})).status,409);
  await pool.query("create function omit_service_base_audit() returns trigger language plpgsql as $$begin return null;end$$;"
    +"create trigger omit_service_base_audit before insert on audit_logs for each row when (new.entity_type='Service Base Margin') execute function omit_service_base_audit()");
  try {
    const failure=await write(2,save);
    assert.equal(failure.status,409);
    assert.equal(failure.body.error.code,'SERVICE_MARGIN_BASE_AUDIT_UNAVAILABLE');
    assert.equal((await inspect(2)).saved,null);
  } finally {
    await pool.query('drop trigger omit_service_base_audit on audit_logs; drop function omit_service_base_audit()');
  }
  const concurrent=await Promise.all([write(2,save),write(2,save)]);
  for(const r of concurrent) assert.equal(r.status,201,JSON.stringify(r.body));
  assert.equal(concurrent.filter(r=>r.body.replayed).length,1);
  const first=concurrent[0].body.saved;
  assert.deepEqual(concurrent[1].body.saved,first);
  assert.deepEqual(first.result,{version:'managed-service-base-month/1',currency:'USD',
    billable:'125.00',retainedCost:'69.44',margin:'55.56',marginPercent:'44.45'});
  assert.equal(first.marginId,initial.marginId);
  assert.equal(first.rateDate,initial.rateDate);
  assert.equal(first.rateEvidence.id,exact.id);
  assert.equal(first.profileId,initial.offer.profileId);
  assert.equal((await write(2,{...save,reason:'Different reuse of synthetic request'})).status,409);
  const changed=await setRate('0.50',initial.rateDate,exact.id);
  assert.equal((await write(2,{...save,requestId:randomUUID(),previousId:first.id})).status,409);
  const revised=await write(2,{...save,requestId:randomUUID(),rateId:changed.id,previousId:first.id});
  assert.equal(revised.status,201,JSON.stringify(revised.body));
  const second=revised.body.saved;
  assert.deepEqual(second.result,{version:'managed-service-base-month/1',currency:'USD',
    billable:'50.00',retainedCost:'27.78',margin:'22.22',marginPercent:'44.44'});
  assert.deepEqual((await inspect(2,1)).saved,first);
  assert.deepEqual((await inspect(2)).saved,second);
  const converted=await portfolio();
  const item=converted.items[0];
  assert.deepEqual([item.id,item.version,item.percent,item.status],[engagement.id,2,'44.44','Below']);
  assert.deepEqual(item.base,{currency:'USD',billable:'50.00',retainedCost:'27.78',margin:'22.22',marginPercent:'44.44',
    revision:2,rateDate:second.rateDate,rateRevision:changed.revision});
  assert.deepEqual(converted.baseCurrency,{coverage:{visible:1,unretained:0,unconverted:0,incomplete:0,complete:1},
    totals:[{currency:'USD',engagementCount:1,billable:'50',retainedCost:'27.78',margin:'22.22',marginPercent:'44.44'}]});
  const next=await portfolio('&after='+encodeURIComponent(engagement.id));
  assert.deepEqual(next.items,[]);
  assert.deepEqual(next.baseCurrency,converted.baseCurrency);
  assert.equal((await request(basePortfolio,{scope:{...commercialFixture,legalEntityId:'synthetic-foreign'}})).status,403);
  assert.equal((await write(1,save)).status,409);
  const oldSource=await inspect(1);
  const oldRate=oldSource.offer.rate ?? await setRate('0.5',oldSource.rateDate);
  const incomplete=await write(1,{...save,requestId:randomUUID(),rateId:oldRate.id,profileId:oldSource.offer.profileId});
  assert.equal(incomplete.status,201,JSON.stringify(incomplete.body));
  assert.equal(incomplete.body.saved.result.margin,null);
  assert.equal(incomplete.body.saved.result.marginPercent,null);
  assert.deepEqual(await portfolio(),converted,'An older converted native version must stay outside portfolio totals');
  const {rows:[negative]}=await pool.query("select service_margin_base_result($1,'USD',1.25,2,'HALF_EVEN') result",
    [{billable:'-4',retainedCost:'2',margin:'-6'}]);
  assert.deepEqual(negative.result,{version:'managed-service-base-month/1',currency:'USD',billable:'-5.00',
    retainedCost:'2.50',margin:'-7.50',marginPercent:null});
  const {rows:[cap]}=await pool.query("select service_margin_base_rate_date(jsonb_populate_record(null::commercial_service_margin_versions,$1))::text as cap_date",
    [{month_start:'2020-02-01',created_at:'2020-03-02T00:00:00Z'}]);
  assert.equal(cap.cap_date,'2020-02-29');
  const {rows:[unchanged]}=await pool.query('select report from commercial_service_margin_versions where id=$1',[initial.marginId]);
  assert.deepEqual(unchanged.report,native);
  await assert.rejects(pool.query('delete from commercial_service_margin_base_versions where id=$1',[first.id]));
  const {rows:[audit]}=await pool.query("select old_value,new_value from audit_logs where entity_type='Service Base Margin' and entity_id=$1",[second.id]);
  assert.deepEqual(audit,{old_value:{id:first.id},new_value:{id:second.id,marginId:initial.marginId,profileId:second.profileId,
    rateId:changed.id,rateDate:initial.rateDate,revision:2}});
  await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.service_margin.record'");
  try {
    assert.deepEqual((await inspect(2)).saved,second);
  const converted=await portfolio();
  const item=converted.items[0];
  assert.deepEqual([item.id,item.version,item.percent,item.status],[engagement.id,2,'44.44','Below']);
  assert.deepEqual(item.base,{currency:'USD',billable:'50.00',retainedCost:'27.78',margin:'22.22',marginPercent:'44.44',
    revision:2,rateDate:second.rateDate,rateRevision:changed.revision});
  assert.deepEqual(converted.baseCurrency,{coverage:{visible:1,unretained:0,unconverted:0,incomplete:0,complete:1},
    totals:[{currency:'USD',engagementCount:1,billable:'50',retainedCost:'27.78',margin:'22.22',marginPercent:'44.44'}]});
  const next=await portfolio('&after='+encodeURIComponent(engagement.id));
  assert.deepEqual(next.items,[]);
  assert.deepEqual(next.baseCurrency,converted.baseCurrency);
  assert.equal((await request(basePortfolio,{scope:{...commercialFixture,legalEntityId:'synthetic-foreign'}})).status,403);
    assert.equal((await write(2,save)).status,403);
  } finally {
    await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='commercial.service_margin.record'");
  }
}
