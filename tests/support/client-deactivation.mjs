import assert from 'node:assert/strict';
import {rejectLegacyAudit,verifyLegacyAudit} from './legacy-audit-test.mjs';

export async function verifyClientDeactivation({pool,baseUrl,token,actorId,applyClients,applyClientsV1}) {
  const id = 'client-dependency-test';
  const name = 'Synthetic project dependency client';
  const row = {id,name,status:'Inactive'};
  const headers = {Authorization:'Bearer '+token,'Content-Type':'application/json',
    'X-Organization-Id':'org-default','X-Legal-Entity-Id':'legal-default'};
  const save = () => fetch(baseUrl+'/api/clients',{method:'POST',headers,body:JSON.stringify({...row,name:name+' renamed'})});
  const deactivate = () => fetch(baseUrl+'/api/clients/'+id,{method:'DELETE',headers});
  await pool.query("insert into clients(id,name,status,organization_id,legal_entity_id) values($1,$2,'Active','org-default','legal-default')",[id,name]);
  await pool.query(`insert into projects(id,project_code,name,client,manager_name,start_date,end_date,status,organization_id,legal_entity_id)
    values ('dep-project','DEP-PROJECT','Synthetic dependency',$1,'Manager','2026-01-01','2026-12-31','On Hold','org-default','legal-default')`,[name]);
  assert.equal((await deactivate()).status,409,'a legacy project name still identifies its active client');
  assert.equal((await save()).status,409,'renaming the client in the same save preserves its dependency');
  await pool.query("update projects set client_id=$1, client='Historical display name' where id='dep-project'",[id]);
  const body = {fileName:'client-dependency.csv',rows:[row]};
  for (const response of [
    await applyClients(body),
    await applyClientsV1({...body,schemaVersion:'client-master/1',dryRun:true},'client-dependency-preview'),
    await applyClientsV1({...body,schemaVersion:'client-master/1'},'client-dependency-apply'),
  ]) {
    assert.equal(response.status,200);
    const batch = await response.json();
    assert.equal(batch.validRows,0);
    assert.equal(batch.errors[0].field,'status');
    assert.match(batch.errors[0].message,/active projects/i);
  }
  assert.deepEqual((await pool.query('select status,name from clients where id=$1',[id])).rows,[{status:'Active',name}]);
  assert.equal((await pool.query("select count(*)::int as n from audit_logs where entity_id=$1 and action='Deactivate Blocked'",[id])).rows[0].n,2);
  await pool.query("update projects set status='Completed' where id='dep-project'");
  await pool.query(`insert into projects(id,project_code,name,client,manager_name,start_date,end_date,status,organization_id,legal_entity_id)
    values ('dep-other-entity','DEP-OTHER-ENTITY','Other entity dependency',$1,'Manager','2026-01-01','2026-12-31','Active','org-default','legal-default-other'),
           ('dep-other-org','DEP-OTHER-ORG','Other organization dependency',$1,'Manager','2026-01-01','2026-12-31','Active','org-scope-beta','legal-scope-beta')`,[name]);
  assert.equal((await save()).status,200);
  assert.equal((await pool.query('select status from clients where id=$1',[id])).rows[0].status,'Inactive');
  const projectEvents = async () => (await pool.query(`select old_value,new_value,source,import_batch_id,source_identifier
    from audit_logs where entity_id='dep-project' and action='Update Project Client' order by created_at`)).rows;
  const reference = client => ({client_id:id,client});
  const renamed = name+' renamed';
  assert.deepEqual(await projectEvents(), [{
    old_value:reference('Historical display name'),new_value:reference(renamed),source:'Web',
    import_batch_id:null,source_identifier:null,
  }]);
  const updatedAt = async () => (await pool.query("select updated_at::text as stamp from projects where id='dep-project'")).rows[0].stamp;
  const beforeRepeat = await updatedAt();
  assert.equal((await save()).status,200);
  assert.equal(await updatedAt(),beforeRepeat);
  assert.equal((await projectEvents()).length,1);
  const clientDto=async()=>JSON.parse(JSON.stringify((await pool.query('select * from clients where id=$1',[id])).rows[0]));
  await pool.query("update clients set status='Active' where id=$1",[id]);
  const beforeDelete=await clientDto();
  await rejectLegacyAudit(pool,id,deactivate);
  assert.deepEqual(await clientDto(),beforeDelete);
  const deactivated=await deactivate();
  assert.equal(deactivated.status,200);
  const afterDelete=await deactivated.json();
  assert.equal(afterDelete.status,'Inactive');
  await verifyLegacyAudit(pool,deactivated,{action:'Deactivate Client',entity_id:id,user_id:actorId,active_role:'Admin',
    source:'Web',organization_id:'org-default',legal_entity_id:'legal-default',old_value:beforeDelete,new_value:afterDelete});
  await pool.query("update projects set client_id=null where id='dep-project'");
  const imported = name+' imported';
  const batch = {fileName:'project-client-history.csv',rows:[{id,name:imported,status:'Active'}],schemaVersion:'client-master/1'};
  const preview = await applyClientsV1({...batch,dryRun:true},'project-client-history-preview');
  assert.equal(preview.status,200);
  assert.equal((await preview.json()).validRows,1);
  assert.equal((await projectEvents()).length,1);
  const applied = await applyClientsV1(batch,'project-client-history-apply');
  assert.equal(applied.status,200);
  assert.equal((await applied.json()).validRows,1);
  const events = await projectEvents();
  assert.equal(events.length,2);
  assert.deepEqual(events[1].old_value,{client_id:null,client:renamed});
  assert.deepEqual(events[1].new_value,reference(imported));
  assert.equal(events[1].source,'Client Master CSV');
  assert.equal(events[1].source_identifier,id);
  assert.ok(events[1].import_batch_id);
  assert.equal((await pool.query("select count(*)::int as n from audit_logs where entity_id in ('dep-other-entity','dep-other-org') and action='Update Project Client'")).rows[0].n,0);
}
