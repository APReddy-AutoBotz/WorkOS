import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {commercialFixture as scope} from './commercial-drafting-test.mjs';

export async function assertWorkforceEvidenceAudit(pool,response,actor) {
  const {evidence,csv,employeeId}=response.body;
  const {result,artifact}=evidence;
  const forecast=result.calculationVersion==='native-forecast/1';
  const [action,type]=forecast?['Retain Native Forecast Evidence','NativeForecastEvidence']:
    ['Retain Actual Work Evidence','ActualWorkEvidence'];
  const {rows}=await pool.query(`select action,entity_type,user_id,active_role,organization_id,legal_entity_id,
    source,operation_id,correlation_id,reason,created_at,old_value,new_value
    from audit_logs where module='Reports' and action=$1 and entity_id=$2`,[action,evidence.id]);
  assert.equal(rows.length,1);
  const [audit]=rows;
  assert.deepEqual([audit.action,audit.entity_type,audit.user_id,audit.active_role,
    audit.organization_id,audit.legal_entity_id,audit.source,audit.reason],
  [action,type,actor.id,actor.role,scope.organizationId,scope.legalEntityId,'Web',evidence.reason]);
  assert.equal(audit.operation_id,response.response.headers.get('x-operation-id'));
  assert.equal(audit.correlation_id,response.response.headers.get('x-correlation-id'));
  assert.ok(audit.created_at instanceof Date);
  assert.equal(audit.old_value,null);
  assert.equal(artifact.sha256,createHash('sha256').update(csv).digest('hex'));
  assert.equal(artifact.bytes,Buffer.byteLength(csv));
  const metrics=forecast?{months:result.months,quantityUnit:result.quantityUnit}:
    {includedHoursExact:result.includedHoursExact,eligibleAvailableHoursExact:result.eligibleAvailableHoursExact};
  assert.deepEqual(audit.new_value,{id:evidence.id,employeeId,sequence:evidence.sequence,
    calculationVersion:result.calculationVersion,startsOn:result.startsOn,endsOn:result.endsOn,
    sourceToken:result.sourceToken,status:result.status,...metrics,artifactSha256:artifact.sha256,artifactBytes:artifact.bytes});
}

export async function assertWorkforceEvidenceAuditRollback(pool,kind,requestId,write) {
  assert.ok(['actual_work_evidence','native_forecast_evidence'].includes(kind));
  await pool.query(`
    create function synthetic_workforce_digest_refusal() returns trigger language plpgsql as $$
    begin new.new_value:=new.new_value - 'artifactSha256'; return new; end $$;
    create trigger synthetic_workforce_digest_refusal before insert on audit_logs for each row
      when (new.action in ('Retain Actual Work Evidence','Retain Native Forecast Evidence'))
      execute function synthetic_workforce_digest_refusal()
  `);
  try {
    const response=await write();
    assert.equal(response.status,409,JSON.stringify(response.body));
    const {rows:[proof]}=await pool.query(`select
      exists(select from ${kind} where request_id=$1) evidence,
      exists(select from audit_logs where operation_id=$2) audit`,[requestId,response.response.headers.get('x-operation-id')]);
    assert.deepEqual(proof,{evidence:false,audit:false});
  } finally {
    await pool.query('drop trigger synthetic_workforce_digest_refusal on audit_logs; drop function synthetic_workforce_digest_refusal()');
  }
}
