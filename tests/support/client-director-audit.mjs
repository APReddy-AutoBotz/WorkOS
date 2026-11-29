import assert from 'node:assert/strict';

export async function verifyClientDirectorAudit({pool,baseUrl,token,applyClients,applyClientsV1}) {
  const first = 'cd-audit-owner';
  const second = 'cd-import-provenance-test';
  const id = 'client-director-audit';
  const name = 'Synthetic regional ownership';
  await pool.query('insert into country_directors(id,name,region) values($1,$2,$3)',[first,'Synthetic second director','Synthetic']);
  const save = directorIds => fetch(baseUrl+'/api/clients',{method:'POST',headers:{
    Authorization:'Bearer '+token,'Content-Type':'application/json','X-Organization-Id':'org-default','X-Legal-Entity-Id':'legal-default',
  },body:JSON.stringify({id,name,country_director_ids:directorIds})});
  const check = async (action,before,after) => {
    const {rows:[entry]} = await pool.query('select old_value,new_value from audit_logs where action=$1 and entity_id=$2',[action,id]);
    assert.deepEqual(entry.old_value === null ? null : entry.old_value.country_director_ids,before);
    assert.deepEqual(entry.new_value.country_director_ids,after);
    const links = await pool.query('select country_director_id from client_country_director_map where client_id=$1 order by country_director_id',[id]);
    assert.deepEqual(links.rows.map(link=>link.country_director_id),after);
  };
  assert.equal((await save([second,first,first])).status,200);
  await check('Create Client',null,[first,second]);
  assert.equal((await save([second])).status,200);
  await check('Update Client',[first,second],[second]);
  const row = {id,name,countryDirectorIds:[first,first]};
  const body = {fileName:'synthetic-director-audit.csv',rows:[row]};
  const legacy = await applyClients(body);
  assert.equal((await legacy.json()).validRows,1);
  await check('Import Update Client',[second],[first]);
  const clear = {...body,schemaVersion:'client-master/1',rows:[{id,name,countryDirectorIds:[]}]};
  const preview = await applyClientsV1({...clear,dryRun:true},'regional-owner-preview');
  assert.equal((await preview.json()).validRows,1);
  await check('Import Update Client',[second],[first]);
  const result = await applyClientsV1(clear,'regional-owner-clear');
  const batch = await result.json();
  assert.equal(batch.validRows,1);
  const receipt = await pool.query('select old_value,new_value from audit_logs where import_batch_id=$1 and entity_id=$2',[batch.log.id,id]);
  assert.deepEqual(receipt.rows[0].old_value.country_director_ids,[first]);
  assert.deepEqual(receipt.rows[0].new_value.country_director_ids,[]);
  assert.equal((await pool.query('select 1 from client_country_director_map where client_id=$1',[id])).rowCount,0);
  assert.equal((await (await applyClientsV1(clear,'regional-owner-clear')).json()).log.id,batch.log.id);
  assert.equal((await pool.query('select 1 from audit_logs where import_batch_id=$1 and entity_id=$2',[batch.log.id,id])).rowCount,1);
}
