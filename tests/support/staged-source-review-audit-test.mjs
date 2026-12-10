import assert from 'node:assert/strict';

export async function withMissingStagedReviewWitness(pool, run, module='Commercial Approvals') {
  assert.ok(['Commercial Approvals','Budget Approvals'].includes(module));
  await pool.query(`
    create function omit_staged_review_witness() returns trigger language plpgsql as $$
    begin new.new_value:=new.new_value - 'termsWitness'; return new; end $$;
    create trigger omit_staged_review_witness before insert on audit_logs for each row
    when (new.module='${module}') execute function omit_staged_review_witness()
  `);
  try {
    return await run();
  } finally {
    await pool.query('drop trigger omit_staged_review_witness on audit_logs; drop function omit_staged_review_witness()');
  }
}

export async function assertStagedSourceReviewAudit(pool, {scope, label, draftId, sourceId, policyId, proposer, applied, sourceType}) {
  const budget=Boolean(sourceType);
  const module=budget?'Budget Approvals':'Commercial Approvals';
  const {rows:[draft]}=await pool.query(`select d.witness,d.policy_id,p.entity_id,p.entity_type,jsonb_array_length(p.stages) stage_count
    from budget_approval_drafts d join budget_approval_policies p on p.id=d.policy_id where d.id=$1`,[draftId]);
  assert.deepEqual([draft.entity_id,draft.policy_id],[sourceId,policyId]);
  if (budget) assert.equal(draft.entity_type,sourceType);
  const {rows:transitions}=await pool.query(`select sequence,outcome,actor_id,active_role,delegation_binding_id,operation_id
    from budget_approval_transitions where draft_id=$1 order by sequence`,[draftId]);
  const {rows}=await pool.query(`select action,actor.user_id,actor.active_role,actor.organization_id,actor.legal_entity_id,
      actor.old_value,actor.new_value,actor.operation_id,actor.correlation_id,actor.source,actor.created_at
    from audit_logs actor where module=$1 and entity_type=$2 and entity_id=$3`,[module,label,draftId]);
  assert.equal(rows.length,1+transitions.length+Number(Boolean(applied)));
  const refs={sourceId,policyId,termsWitness:draft.witness,...(budget?{sourceType}:{})};
  function compare(audit,action,actor,before,after) {
    assert.ok(audit,action);
    assert.deepEqual([audit.action,audit.user_id,audit.active_role,audit.organization_id,audit.legal_entity_id,audit.source],
      [action,actor.id,actor.role,scope.organizationId,scope.legalEntityId,'Web']);
    assert.ok(audit.correlation_id && audit.operation_id && audit.created_at instanceof Date);
    assert.deepEqual(audit.old_value,before);
    assert.deepEqual(audit.new_value,budget?{budgetApprovalRecord:draftId,...after}:after);
  }
  const save=budget?'Save Budget Approval Draft':'Save '+label;
  compare(rows.find(row=>row.action===save),save,proposer,null,{...refs,status:'Draft',stage:null});
  for(const transition of transitions) {
    const {sequence,outcome,delegation_binding_id:binding}=transition;
    const action=budget?(sequence===0?'Submit Budget Approval':outcome==='Rejected'?'Reject Budget Proposal':'Approve Budget Stage'):
      (sequence===0?'Submit ':'Decide ')+label;
    const status=outcome==='Rejected'?'Rejected':sequence===draft.stage_count?'Approved':'Pending';
    compare(rows.find(row=>row.operation_id===transition.operation_id),action,{id:transition.actor_id,role:transition.active_role},
      {...refs,status:sequence===0?'Draft':'Pending',stage:sequence===0?null:sequence-1},
      {...refs,status,stage:status==='Pending'?sequence:null,sequence,outcome,...(binding?{delegationBindingId:binding}:{})});
  }
  if (applied) {
    const action=budget?'Adopt Budget Approval':'Apply '+label;
    const audit=rows.find(row=>row.action===action);
    compare(audit,action,applied.actor,{...refs,status:'Approved',stage:null},
      {...refs,status:'Applied',stage:null,appliedId:applied.id});
    assert.equal(audit.operation_id,applied.headers.get('x-operation-id'));
    assert.equal(audit.correlation_id,applied.headers.get('x-correlation-id'));
  }
}
