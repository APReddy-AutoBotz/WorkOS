import assert from 'node:assert/strict';
import { commercialFixture as scope } from './commercial-drafting-test.mjs';

export const invoiceActionTemplateSnapshot=(template)=>({
  templateId:template.id,engagementId:template.engagementId,sequence:template.sequence,
  effectiveFrom:template.effectiveFrom,locale:template.definition.locale,eventKey:template.definition.key,
});

export async function assertInvoiceActionAudit(pool,{recordId,actor,headers,kind,before,after}) {
  const {rows}=await pool.query(`select action,entity_type,user_id,active_role,organization_id,legal_entity_id,
    source,operation_id,correlation_id,reason,created_at,old_value,new_value
    from audit_logs where module='Invoice Action Notice' and entity_id=$1`,[recordId]);
  assert.equal(rows.length,1);
  const [audit]=rows;
  const [action,type]=kind==='template'?['Configure Template','InvoiceActionTemplate']:[
    after.triggerKind==='EMPTY_DRAFT_ASSESSMENT'?'Assess Empty Draft':'Assess Draft Remediation','InvoiceActionEvent',
  ];
  assert.deepEqual([audit.action,audit.entity_type,audit.user_id,audit.active_role,
    audit.organization_id,audit.legal_entity_id,audit.source],
  [action,type,actor.id,actor.role,scope.organizationId,scope.legalEntityId,'Web']);
  assert.equal(audit.correlation_id,headers.get('x-correlation-id'));
  assert.equal(audit.operation_id,headers.get('x-operation-id'));
  assert.ok(audit.reason && audit.created_at instanceof Date);
  assert.deepEqual(audit.old_value,before);
  assert.deepEqual(audit.new_value,after);
}

export function invoiceActionAssessmentSnapshot(event,template,delivery) {
  return {eventId:event.id,batchId:event.batchId,templateId:template.id,templateSequence:template.sequence,
    eventKey:event.eventKey,triggerKind:event.triggerKind,lineageHash:event.lineageHash,lineCount:event.lineCount,
    locale:template.definition.locale,...delivery};
}

export async function withIncompleteInvoiceActionAudit(pool,run) {
  await pool.query(`
    create function synthetic_incomplete_action_audit() returns trigger language plpgsql as $$
    begin
      if new.entity_type='InvoiceActionTemplate' then new.old_value:=null;
      else new.new_value:=new.new_value - 'triggerKind';
      end if;
      return new;
    end $$;
    create trigger synthetic_incomplete_action_audit before insert on audit_logs for each row
      when (new.module='Invoice Action Notice') execute function synthetic_incomplete_action_audit()
  `);
  try {
    return await run();
  } finally {
    await pool.query('drop trigger synthetic_incomplete_action_audit on audit_logs; drop function synthetic_incomplete_action_audit()');
  }
}
