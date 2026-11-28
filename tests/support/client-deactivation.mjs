import assert from 'node:assert/strict';

export async function verifyClientDeactivation({pool,baseUrl,token,applyClients,applyClientsV1}) {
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
}
