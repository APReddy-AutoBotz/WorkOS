import assert from 'node:assert/strict';

export async function withLegacyInvoiceDraftAudit(pool, olderApplication, run) {
  await pool.query(`
    create function write_legacy_invoice_draft_audit() returns trigger language plpgsql as $$
    begin
      new.old_value:=null;
      new.new_value:=new.new_value - array['state','reservedLineCount','sourceType','ownerUserId','ownerRole',
        'eventId','itemVersion','releasedLineCount'];
      ${olderApplication ? `perform set_config('workos.invoice_draft_context',
        (current_setting('workos.invoice_draft_context')::jsonb - 'draftAuditVersion')::text,true);` : ''}
      return new;
    end $$;
    create trigger write_legacy_invoice_draft_audit before insert on audit_logs for each row
    when(new.module='Invoice Draft') execute function write_legacy_invoice_draft_audit()
  `);
  try {
    return await run();
  } finally {
    await pool.query('drop trigger write_legacy_invoice_draft_audit on audit_logs; drop function write_legacy_invoice_draft_audit()');
  }
}

export async function assertInvoiceDraftAudit(pool, {id, action, scope, actor, headers, before, after}) {
  const {rows}=await pool.query(`
    select action,user_id,active_role,organization_id,legal_entity_id,created_at,
      source,operation_id,correlation_id,old_value,new_value
    from audit_logs where module='Invoice Draft' and entity_type='InvoiceDraft' and entity_id=$1
  `,[id]);
  assert.equal(rows.length,1);
  const [audit]=rows;
  assert.deepEqual([audit.action,audit.user_id,audit.active_role,audit.organization_id,audit.legal_entity_id,audit.source],
    [action,actor.id,actor.role,scope.organizationId,scope.legalEntityId,'Web']);
  assert.ok(audit.created_at instanceof Date);
  assert.ok(audit.operation_id && audit.correlation_id);
  assert.equal(audit.operation_id,headers.get('x-operation-id'));
  assert.equal(audit.correlation_id,headers.get('x-correlation-id'));
  assert.deepEqual(audit.old_value,before);
  assert.deepEqual(audit.new_value,after);
}
