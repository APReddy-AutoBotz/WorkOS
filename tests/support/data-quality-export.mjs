import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {parseCsv} from './csv-output-test.mjs';

export async function verifyDataQualityExport(pool,baseUrl,actorId,token) {
  const endpoint = baseUrl + '/api/reports/data-quality/export';
  const headers = {Authorization:'Bearer '+token,'Content-Type':'application/json',
    'X-Organization-Id':'org-default','X-Legal-Entity-Id':'legal-default'};
  const send = (body={}, overrides={}) => fetch(endpoint,{method:'POST',headers:{...headers,...overrides},body:JSON.stringify(body)});
  const grant = permission => pool.query('insert into user_permission_grants(user_id,permission_key) values($1,$2)',[actorId,permission]);
  const evidence = async () => (await pool.query(`select new_value,organization_id,legal_entity_id,active_role,operation_id
    from audit_logs where user_id=$1 and action='Export Data Quality'`,[actorId])).rows;
  await grant('reports.data_quality');
  assert.equal((await send()).status,403);
  await grant('reports.export');
  assert.equal((await send({score:100})).status,400);
  assert.equal((await send({}, {'X-Legal-Entity-Id':'legal-client-outside-same-org'})).status,403);
  assert.deepEqual(await evidence(),[]);
  const reportUrl = baseUrl + '/api/reports/data-quality';
  const missingTeamsLink = async () => {
    const report = await fetch(reportUrl,{headers});
    assert.equal(report.status,200);
    const {issues} = await report.json();
    return issues.some(issue => issue.entity_id === 'availability-self' && issue.issue_type === 'Missing Teams identity link');
  };
  await pool.query("update employees set teams_user_id='synthetic-legacy' where id='availability-self'");
  assert.equal(await missingTeamsLink(),true);
  await pool.query("insert into teams_user_links(employee_id,teams_user_id,status) values('availability-self','synthetic-quality-link','Pending')");
  assert.equal(await missingTeamsLink(),true);
  await pool.query("update employees set teams_user_id=null where id='availability-self'");
  await pool.query("update teams_user_links set status='Linked' where employee_id='availability-self'");
  assert.equal(await missingTeamsLink(),false);
  await pool.query("update teams_user_links set status='Disabled' where employee_id='availability-self'");
  assert.equal(await missingTeamsLink(),true);
  const response = await send();
  assert.equal(response.status,200);
  const {fileName,csv,issueCount,generatedAt,sha256} = await response.json();
  const [columns,...rows] = parseCsv(csv);
  assert.equal(fileName,'data-quality-report-'+generatedAt.slice(0,10)+'.csv');
  assert.equal(rows.length,issueCount);
  assert.ok(issueCount > 0);
  assert.ok(rows.some(row => row[columns.indexOf('issueType')] === 'Missing Teams identity link'));
  assert.ok(rows.every(row => row[columns.indexOf('entityId')]==='availability-self'));
  const [receipt] = await evidence();
  assert.equal(sha256,receipt.new_value.sha256);
  assert.equal(receipt.new_value.sha256,createHash('sha256').update(csv).digest('hex'));
  assert.equal(receipt.new_value.issueCount,issueCount);
  assert.equal(receipt.new_value.generatedAt,generatedAt);
  assert.equal(receipt.active_role,'Employee');
  assert.equal(receipt.legal_entity_id,'legal-default');
  assert.ok(receipt.operation_id);
  await pool.query(`create function reject_quality_export_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic audit failure'; end $$;
    create trigger quality_export_audit_failure before insert on audit_logs for each row
      when (new.action='Export Data Quality') execute function reject_quality_export_audit()`);
  try {
    const failed = await send();
    assert.equal(failed.status,500);
    assert.doesNotMatch(await failed.text(),/data-quality-report-|availability-self/);
    assert.equal((await evidence()).length,1);
  } finally {
    await pool.query('drop trigger quality_export_audit_failure on audit_logs; drop function reject_quality_export_audit()');
  }
}
