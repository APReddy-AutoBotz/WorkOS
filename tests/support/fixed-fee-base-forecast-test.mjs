import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {commercialFixture as f} from './commercial-drafting-test.mjs';

const rates='/api/organization-setup/exchange-rates';
const ok=(response,status=200)=>{
  assert.equal(response.status,status,JSON.stringify(response.body));
  return response.body;
};

export async function verifyFixedFeeBaseForecast({pool,request,forecastPath,source,zero,missing,reader}) {
  const pathFor=f=>forecastPath+'/'+f.id+'/base-currency';
  const path=pathFor(source);
  const through=source.report.through;
  const inspect=async (suffix='')=>ok(await request(path+suffix));
  const retain=(body,target=path)=>request(target,{method:'POST',body});
  const configure=async (rate,expectedId)=>{
    const r=await request(rates,{method:'PUT',body:{fromCurrency:'GBP',rateOn:through,requestId:randomUUID(),
      expectedId,rate,sourceReference:'Synthetic fixed-fee rate bulletin',reason:'Test the forecast date rate'}});
    return ok(r,201).rate;
  };
  const initial=await inspect();
  assert.deepEqual(initial.offer,{baseCurrency:'USD',rate:null});
  assert.equal(initial.saved,null);
  assert.deepEqual(initial.availability,{expectedRevenue:true,estimatedLaborCost:true});
  assert.equal((await request(path,{identity:reader})).status,403);
  assert.equal((await request(path,{scope:{organizationId:f.organizationId,legalEntityId:'synthetic-foreign'}})).status,403);
  const rate=await configure('0.5',null);
  const command={rateId:rate.id,previousId:null,requestId:randomUUID(),precision:2,rounding:'HALF_EVEN',
    reason:'Retain the organization-base forecast'};
  const unavailable=ok(await request(pathFor(missing)));
  assert.deepEqual(unavailable.availability,{expectedRevenue:true,estimatedLaborCost:false});
  assert.equal((await retain({...command,requestId:randomUUID()},pathFor(missing))).status,409);
  assert.equal((await retain({...command,precision:5})).status,400);

  await pool.query("create function omit_synthetic_base_forecast_audit() returns trigger language plpgsql as "
    +"$$begin return null;end$$; create trigger omit_synthetic_base_forecast before insert on audit_logs "
    +"for each row when (new.entity_type='Fixed Fee Base Forecast') execute function omit_synthetic_base_forecast_audit()");
  try {
    const blocked=await retain(command);
    assert.equal(blocked.status,409,JSON.stringify(blocked.body));
    assert.equal(blocked.body.error.code,'BASE_FORECAST_AUDIT_UNAVAILABLE');
    assert.equal((await inspect()).saved,null);
  } finally {
    await pool.query('drop trigger omit_synthetic_base_forecast on audit_logs; drop function omit_synthetic_base_forecast_audit()');
  }
  const result=await retain(command);
  const first=ok(result,201).saved;
  assert.equal(result.response.headers.get('cache-control'),'no-store');
  assert.equal(first.forecastId,source.id);
  assert.deepEqual(first.rateEvidence,(await inspect()).offer.rate);
  assert.deepEqual(first.result,{version:'fixed-fee-base-forecast/1',currency:'USD',
    expectedRevenue:'65.06',estimatedLaborCost:'50.52',laborMargin:'14.54',marginPercent:'22.35'});
  assert.deepEqual(ok(await retain(command),201),{forecastId:source.id,saved:first,replayed:true});
  assert.equal((await retain({...command,rounding:'DOWN'})).status,409);
  const zeroResult=ok(await retain({...command,requestId:randomUUID()},pathFor(zero)),201).saved;
  assert.deepEqual(zeroResult.result,{version:'fixed-fee-base-forecast/1',currency:'USD',
    expectedRevenue:'0.00',estimatedLaborCost:'50.52',laborMargin:'-50.52',marginPercent:null});

  const nextRate=await configure('1.25',rate.id);
  assert.equal((await retain({...command,requestId:randomUUID(),previousId:first.id})).status,409);
  const second={...command,previousId:first.id,rateId:nextRate.id,requestId:randomUUID()};
  const race=await Promise.all([retain(second),retain({...second,requestId:randomUUID()})]);
  assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);
  const revised=race.find(r=>r.status===201).body.saved;
  assert.equal(revised.revision,2);
  assert.deepEqual(revised.result,{version:'fixed-fee-base-forecast/1',currency:'USD',
    expectedRevenue:'162.65',estimatedLaborCost:'126.30',laborMargin:'36.35',marginPercent:'22.35'});
  assert.equal(revised.previousId,first.id);
  assert.deepEqual((await inspect('?revision=1')).saved,first);
  assert.deepEqual((await inspect()).saved,revised);
  assert.deepEqual(ok(await retain(command),201).saved,first);
  assert.deepEqual(ok(await request(forecastPath+'?through='+through+'&version='+source.version)).saved,source);

  await assert.rejects(pool.query("update commercial_fixed_fee_base_forecasts set result='{}'::jsonb where id=$1",[first.id]));
  const {rows:ledger}=await pool.query("select old_value,new_value from audit_logs where entity_type='Fixed Fee Base Forecast' "
    +"and entity_id in ($1,$2) order by created_at",[first.id,revised.id]);
  assert.deepEqual(ledger,[
    {old_value:null,new_value:{id:first.id,forecastId:source.id,rateId:rate.id,revision:1}},
    {old_value:{id:first.id},new_value:{id:revised.id,forecastId:source.id,rateId:nextRate.id,revision:2}},
  ]);
}
