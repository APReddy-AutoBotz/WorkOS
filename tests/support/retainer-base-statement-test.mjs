import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

const rates='/api/organization-setup/exchange-rates';
const good=(r,status=200)=>{
  assert.equal(r.status,status,JSON.stringify(r.body));
  return r.body;
};

export async function verifyRetainerBaseStatement({pool,request,statementPath,record,rejected,finance,reader,scope}) {
  const pathFor=id=>statementPath+'/'+id+'/base-currency';
  const path=pathFor(record.id);
  const get=async (suffix='')=>good(await request(path+suffix,{identity:finance}));
  const save=(body,url=path)=>request(url,{identity:finance,method:'POST',body});
  const initial=await get();
  const endsOn=initial.endsOn;
  assert.equal(endsOn,'2020-12-31');
  assert.equal(initial.nativeCurrency,'GBP');
  assert.equal(initial.reviewId,record.review.id);
  assert.equal(initial.saved,null);
  assert.deepEqual(initial.offer,{baseCurrency:'USD',rate:null});
  assert.equal((await request(path,{identity:reader})).status,403);
  assert.equal((await request(path,{identity:finance,scope:{...scope,legalEntityId:'synthetic-foreign'}})).status,403);
  assert.equal((await request(pathFor(rejected.id),{identity:finance})).status,409);
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) values ('Admin','settings.manage',true) "
    +"on conflict(role_name,permission_key) do update set enabled=true");
  const setRate=async (rate,expectedId,rateOn=endsOn)=>good(await request(rates,{method:'PUT',body:{
    fromCurrency:'GBP',rateOn,expectedId,requestId:randomUUID(),rate,
    sourceReference:'Synthetic retainer exchange-rate bulletin',reason:'Verify the closed-period rate',
  }}),201).rate;
  const wrong=await setRate('0.9',null,'2020-01-01');
  const command={rateId:wrong.id,previousId:null,requestId:randomUUID(),precision:2,rounding:'HALF_EVEN',
    reason:'Retain USD reporting figures for the approved statement'};
  assert.equal((await get()).offer.rate,null);
  assert.equal((await save(command)).status,409);
  const firstRate=await setRate('0.500000000001',null);
  const retain={...command,rateId:firstRate.id};
  assert.equal((await save(retain,pathFor(rejected.id))).status,409);
  await pool.query("create function omit_synthetic_retainer_base_audit() returns trigger language plpgsql as "
    +"$$begin return null;end$$; create trigger omit_synthetic_retainer_base before insert on audit_logs "
    +"for each row when (new.entity_type='Retainer Base Statement') execute function omit_synthetic_retainer_base_audit()");
  try {
    const failed=await save(retain);
    assert.equal(failed.status,409);
    assert.equal(failed.body.error.code,'RETAINER_BASE_AUDIT_UNAVAILABLE');
    assert.equal((await get()).saved,null);
  } finally {
    await pool.query('drop trigger omit_synthetic_retainer_base on audit_logs; drop function omit_synthetic_retainer_base_audit()');
  }
  const response=await save(retain);
  const first=good(response,201).saved;
  assert.equal(response.response.headers.get('cache-control'),'no-store');
  assert.equal(first.reviewId,record.review.id);
  assert.deepEqual(first.rateEvidence,(await get()).offer.rate);
  assert.deepEqual(first.result,{version:'retainer-base-statement/1',currency:'USD',
    baseFee:'1750.00',overage:'0.00',total:'1750.00'});
  assert.deepEqual(good(await save(retain),201),{statementId:record.id,saved:first,replayed:true});
  assert.equal((await save({...retain,rounding:'DOWN'})).status,409);
  const next=await setRate('1.25',firstRate.id);
  assert.equal((await save({...retain,requestId:randomUUID(),previousId:first.id})).status,409);
  const revised={...retain,previousId:first.id,rateId:next.id,requestId:randomUUID()};
  const concurrent=await Promise.all([save(revised),save({...revised,requestId:randomUUID()})]);
  assert.deepEqual(concurrent.map(r=>r.status).sort(),[201,409]);
  const second=concurrent.find(r=>r.status===201).body.saved;
  assert.equal(second.revision,2);
  assert.deepEqual(second.result,{version:'retainer-base-statement/1',currency:'USD',
    baseFee:'4375.00',overage:'0.00',total:'4375.00'});
  assert.deepEqual((await get('?revision=1')).saved,first);
  assert.deepEqual((await get()).saved,second);
  assert.deepEqual(good(await save(retain),201).saved,first);
  assert.deepEqual(good(await request(statementPath+'/review?statementId='+record.id,{identity:finance})).record,record);
  await assert.rejects(pool.query("update commercial_retainer_base_statements set result='{}'::jsonb where id=$1",[first.id]));
  const {rows:ledger}=await pool.query("select old_value,new_value from audit_logs where entity_type='Retainer Base Statement' order by created_at");
  assert.deepEqual(ledger,[
    {old_value:null,new_value:{id:first.id,statementId:record.id,reviewId:record.review.id,rateId:firstRate.id,revision:1}},
    {old_value:{id:first.id},new_value:{id:second.id,statementId:record.id,reviewId:record.review.id,rateId:next.id,revision:2}},
  ]);
}
