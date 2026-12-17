import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {commercialFixture as f} from './commercial-drafting-test.mjs';

const ratePath='/api/organization-setup/exchange-rates';

export async function verifyTmBaseCurrency({pool,request,base,source,expectedOwnerKey,reader}) {
  const path=base+'/valuations/'+source.id+'/base-currency';
  const date=source.sourceEvidence.workDate;
  const post=(body,options)=>request(path,{method:'POST',body,...options});
  const get=async (suffix='')=>{
    const result=await request(path+suffix);
    assert.equal(result.status,200,JSON.stringify(result.body));
    return result.body;
  };
  assert.deepEqual((await get()).offer,{baseCurrency:'USD',rate:null});
  const {rows:[profile]}=await pool.query("update organization_profile_versions set base_currency='GBP' where organization_id=$1 "
    +"and $2::date between effective_from and coalesce(effective_to,'infinity') returning id",[f.organizationId,date]);
  let secondCommand;
  let latest;
  try {
    const saveRate=async (rate,expectedId)=>{
      const result=await request(ratePath,{method:'PUT',body:{
        fromCurrency:'USD',rateOn:date,expectedId,requestId:randomUUID(),rate,
        sourceReference:'Synthetic valuation rate source',reason:'Test dated base rate',
      }});
      assert.equal(result.status,201,JSON.stringify(result.body));
      return result.body.rate;
    };
    const command={
      expectedOwnerKey,requestId:randomUUID(),rateId:randomUUID(),previousId:null,
      precision:2,rounding:'HALF_EVEN',reason:'Retain organization base value',
    };
    assert.deepEqual((await get()).offer,{baseCurrency:'GBP',rate:null});
    assert.equal((await post(command)).status,409,'missing exact scoped daily rate must fail');
    const rate=await saveRate('0.500000000001',null);
    assert.equal((await get()).offer.rate.id,rate.id);
    assert.equal((await request(path,{identity:reader})).status,403);
    assert.equal((await request(path,{scope:{organizationId:f.organizationId,legalEntityId:'synthetic-foreign'}})).status,403);
    assert.equal((await post({...command,rateId:rate.id,precision:5})).status,400);

    const firstCommand={...command,rateId:rate.id};
    const response=await post(firstCommand);
    assert.equal(response.status,201,JSON.stringify(response.body));
    const first=response.body.baseValuation;
    assert.deepEqual(first.rateEvidence,(await get()).offer.rate);
    assert.equal(first.rateEvidence.rate,'0.500000000001');
    assert.deepEqual(first.result,{version:'tm-base-valuation/1',currency:'GBP',billable:'62.58',cost:'25.00',margin:'37.58'});
    assert.equal(response.response.headers.get('cache-control'),'no-store');
    const replacement=await saveRate('0.6',rate.id);
    assert.equal((await post({...firstCommand,requestId:randomUUID(),previousId:first.id})).status,409);
    assert.deepEqual((await post(firstCommand)).body.baseValuation,first);
    assert.equal((await post({...firstCommand,rounding:'DOWN'})).status,409);

    secondCommand={...command,requestId:randomUUID(),rateId:replacement.id,previousId:first.id};
    await pool.query("alter table audit_logs add constraint reject_synthetic_tm_base check (entity_type<>'TMBaseValuation') not valid");
    try {
      assert.equal((await post(secondCommand)).status,409);
      assert.deepEqual((await get()).versions,[first]);
    } finally {
      await pool.query('alter table audit_logs drop constraint reject_synthetic_tm_base');
    }
    const race=await Promise.all([post(secondCommand),post({...secondCommand,requestId:randomUUID()})]);
    assert.deepEqual(race.map(row=>row.status).sort(),[201,409]);
    latest=race.find(row=>row.status===201).body.baseValuation;
    secondCommand={...secondCommand,requestId:latest.requestId};
    assert.deepEqual(latest.result,{version:'tm-base-valuation/1',currency:'GBP',billable:'75.09',cost:'30.00',margin:'45.09'});
    assert.equal(latest.previousId,first.id);
    assert.deepEqual((await get()).versions,[latest,first]);
    assert.deepEqual((await get('?before=2')).versions,[first]);
    const {rows:ledger}=await pool.query("select old_value,new_value from audit_logs where entity_type='TMBaseValuation' order by created_at");
    assert.deepEqual(ledger,[
      {old_value:null,new_value:{id:first.id,valuationId:source.id,rateId:rate.id,revision:1}},
      {old_value:{id:first.id},new_value:{id:latest.id,valuationId:source.id,rateId:replacement.id,revision:2}},
    ]);
    await assert.rejects(pool.query('update commercial_tm_base_valuations set result=$2 where id=$1',[first.id,'{}']));
    await assert.rejects(pool.query('delete from commercial_tm_base_valuations where id=$1',[first.id]));
  } finally {
    await pool.query("update organization_profile_versions set base_currency='USD' where id=$1",[profile.id]);
  }
  assert.deepEqual((await get()).offer,{baseCurrency:'USD',rate:null});
  assert.deepEqual((await get()).versions[0],latest);
  return async ()=>{
    const refused=await post({...secondCommand,requestId:randomUUID(),previousId:latest.id});
    assert.equal(refused.status,409);
    assert.equal(refused.body.error.code,'TM_FINANCIAL_PERIOD_CLOSED');
    assert.deepEqual((await post(secondCommand)).body.baseValuation,latest);
    assert.deepEqual((await get()).versions[0],latest);
  };
}
