import {verifyRiskNoticePolicy} from './fixed-fee-risk-policy-journey.mjs';
import assert from 'node:assert/strict';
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
  await assert.rejects(pool.query('delete from commercial_service_margin_versions'));
  await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.cost_candidates.view'");
  assert.equal((await request(portfolio)).status,403);
  assert.equal((await request(query+'&version=1&thresholdPercent=50')).status,403);
}
