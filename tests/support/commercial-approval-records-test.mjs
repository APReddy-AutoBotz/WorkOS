import assert from 'node:assert/strict';
import {commercialFixture as scope} from './commercial-drafting-test.mjs';

export async function assertCommercialApprovalRecords(pool,request,{path,identity,kind,sourceId,states}) {
  const workflow=await request(path,{identity});
  assert.equal(workflow.status,200,JSON.stringify(workflow.body));
  const oldRows=workflow.body.drafts;
  const draftIds=oldRows.map(row=>row.id);
  const snapshot=async()=>(await pool.query(`select d.id,to_jsonb(d) item,
    (select jsonb_agg(to_jsonb(t) order by t.sequence) from budget_approval_transitions t where t.draft_id=d.id) history
    from budget_approval_drafts d where d.id=any($1::uuid[]) order by d.id`,[draftIds])).rows;
  const before=await snapshot();
  const result=await request(path+'/approval-records',{identity});
  assert.equal(result.status,200,JSON.stringify(result.body));
  assert.equal(result.response.headers.get('cache-control'),'no-store');
  const {organizationId,legalEntityId,contractVersion,records,source,nextBefore}=result.body;
  assert.deepEqual([organizationId,legalEntityId,contractVersion,source,nextBefore],
    [scope.organizationId,scope.legalEntityId,'commercial-approval-records/1',{kind,id:sourceId},workflow.body.nextBefore]);
  assert.deepEqual(records.map(record=>record.id),draftIds);
  const evidence=new Map(before.map(row=>[row.id,row.history??[]]));
  const applications=new Map(oldRows.map(row=>[row.id,row.amendmentId??row.publishedVersionId??row.publishedPolicyId??null]));
  for(const [i,record] of records.entries()){
    const existing=oldRows[i];
    assert.deepEqual(Object.keys(record).sort(),[
      'applicationId','createdAt','currentStage','disposition','history','id','policyId','retirement','source','stageCount','stageDeadline','status',
    ]);
    assert.deepEqual(record.source,source);
    assert.deepEqual([record.policyId,record.currentStage,record.disposition??record.status],
      [existing.policyId,existing.stage,existing.status]);
    assert.equal(record.stageDeadline?.dueAt,existing.stageDeadline?.dueAt);
    if(kind!=='PurchaseOrder'||existing.status!=='Applied') assert.equal(record.applicationId,applications.get(record.id));
    else assert.equal(record.applicationId,sourceId);
    assert.deepEqual(record.history,evidence.get(record.id).map(entry=>({
      sequence:entry.sequence,outcome:entry.outcome,actorId:entry.actor_id,activeRole:entry.active_role,
      operationId:entry.operation_id,reason:entry.reason,createdAt:new Date(entry.created_at).toISOString(),
      delegationBindingId:entry.delegation_binding_id??null,
    })));
    const retirement=existing.withdrawal??existing.resolution;
    assert.deepEqual(record.retirement,retirement?{
      id:retirement.id,actorId:retirement.actorId,activeRole:retirement.activeRole,
      reason:retirement.reason,createdAt:retirement.createdAt,
    }:null);
  }
  if(states) for(const [id,state] of states){
    const row=records.find(item=>item.id===id);
    assert(row,'Expected a shared approval record for the retained source review');
    assert.equal(row.disposition??row.status,state);
  }
  assert.deepEqual(await snapshot(),before);
  return records;
}
