import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {commercialFixture as f} from './commercial-drafting-test.mjs';

const base='/api/v1/governed-tm-valuations';
const ok=(result,status=200)=>{
  assert.equal(result.status,status,JSON.stringify(result.body));
  return result.body;
};

export async function verifyTmBasePeriod({pool,request,valuation,expectedOwnerKey}) {
  const day=valuation.sourceEvidence.workDate;
  const range={engagementId:valuation.engagementId,start:day,end:day};
  const native=ok(await request(base+'/period-summary?'+new URLSearchParams({...range,includeMembershipKey:'true'})));
  const retained=ok(await request(base+'/period-versions',{method:'POST',body:{
    ...range,expectedOwnerKey,membershipKey:native.membershipKey,
  }}),201);
  const path=base+'/period-versions/'+retained.id+'/base-currency';
  const query=new URLSearchParams({...range,sequence:String(retained.sequence)});
  const inspect=async (options={})=>ok(await request(path+'?'+new URLSearchParams({...Object.fromEntries(query),...options})));
  const post=evidenceKey=>request(path+'?'+query,{method:'POST',body:{expectedOwnerKey,evidenceKey}});
  const inspectMembers=async (revision,offset=0)=>ok(await request(path+'/'+revision.id+'/members?'+query+'&offset='+offset));
  const same=await inspect();
  assert.equal(same.retained,null);
  assert.equal(same.preview.coverage.missingConversions,0);
  assert.deepEqual(same.preview.coverage.totals,retained.totals);
  await pool.query("alter table audit_logs add constraint reject_synthetic_base_period check (entity_type<>'TMBasePeriod') not valid");
  try {
    assert.equal((await post(same.preview.evidenceKey)).status,409);
    assert.equal((await inspect()).retained,null);
  } finally {
    await pool.query('alter table audit_logs drop constraint reject_synthetic_base_period');
  }
  const race=await Promise.all([post(same.preview.evidenceKey),post(same.preview.evidenceKey)]);
  assert.deepEqual(race.map(row=>row.status).sort(),[200,201]);
  const first=race[0].body.retained;
  assert.deepEqual(race[1].body.retained,first);
  const nativeMembers=await inspectMembers(first);
  assert.equal(nativeMembers.count,same.preview.coverage.sourceCount);
  assert(nativeMembers.members.length>1,'exercise complete coverage across multiple native valuations');
  assert(nativeMembers.members.every(m=>m.baseCurrency==='USD' && m.baseValuationId===null && m.rateId===null));

  const {rows:[profile]}=await pool.query("update organization_profile_versions set base_currency='GBP' where organization_id=$1 "
    +"and $2::date between effective_from and coalesce(effective_to,'infinity') returning id",[f.organizationId,day]);
  try {
    const incomplete=await inspect();
    assert.equal(incomplete.preview.evidenceKey,null);
    assert.deepEqual(incomplete.preview.coverage.totals,[]);
    assert.equal(incomplete.preview.coverage.missingConversions,nativeMembers.count-1);
    assert.deepEqual(incomplete.retained,first);
    const forged='0'.repeat(64);
    assert.equal((await post(forged)).status,409);
    for(const row of nativeMembers.members.filter(m=>m.valuationId!==valuation.id)){
      const link=base+'/valuations/'+row.valuationId+'/base-currency';
      const offer=ok(await request(link)).offer;
      ok(await request(link,{method:'POST',body:{expectedOwnerKey,requestId:randomUUID(),rateId:offer.rate.id,
        previousId:null,precision:2,rounding:'HALF_EVEN',reason:'Count this retained conversion in the period'}}),201);
    }
    const covered=await inspect();
    assert.equal(covered.preview.coverage.missingConversions,0);
    assert.equal(covered.preview.coverage.sourceCount,nativeMembers.count);
    const second=ok(await post(covered.preview.evidenceKey),201).retained;
    assert.equal(second.revision,2);
    assert.equal(second.previousId,first.id);
    assert.deepEqual(second.summary,covered.preview.coverage);
    assert.equal(second.summary.totals[0].currency,'GBP');
    const page=await inspectMembers(second);
    assert(page.members.every(m=>m.baseCurrency==='GBP' && m.baseValuationId && m.rateId));
    assert.deepEqual((await inspectMembers(second,1)).members,page.members.slice(1));
    assert.deepEqual((await inspect({revision:'1'})).retained,first);
    assert.deepEqual(ok(await post(same.preview.evidenceKey)).retained,first);
    assert.equal((await request(path+'?'+query,{scope:{organizationId:f.organizationId,legalEntityId:'synthetic-foreign'}})).status,403);
    await assert.rejects(pool.query("update commercial_tm_base_period_versions set summary='{}' where id=$1",[second.id]));
    const ledger=(await pool.query("select old_value,new_value from audit_logs where entity_type='TMBasePeriod' order by created_at")).rows;
    assert.deepEqual(ledger,[
      {old_value:null,new_value:{id:first.id,periodId:retained.id,revision:1,evidenceKey:first.evidenceKey}},
      {old_value:{id:first.id},new_value:{id:second.id,periodId:retained.id,revision:2,evidenceKey:second.evidenceKey}},
    ]);
  } finally {
    await pool.query("update organization_profile_versions set base_currency='USD' where id=$1",[profile.id]);
  }
}
