import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {commercialFixture,withCommercialApi} from './commercial-drafting-test.mjs';

export async function seedCommercialRiskEmailPolicy(pool, actorId, scope = commercialFixture) {
  await pool.query(`insert into commercial_risk_channel_policies
    (organization_id,legal_entity_id,event_key,revision,channel,mode,locale,subject,body,actor_id,active_role,reason)
    values ($1,$2,'commercial.risk_threshold_breached',1,'Email','Required','en','Synthetic commercial risk notice',
      'Review the retained risk evidence in the signed-in workspace.',$3,'Admin','Synthetic commercial risk fixture')`,
  [scope.organizationId,scope.legalEntityId,actorId]);
}

export async function assertCommercialRiskIntent(pool, sourceKind, receiptId, accountId, eventId, reasons) {
  const {rows} = await pool.query(`select d.source_kind,d.account_id,d.event_id,d.operation_id,d.recipient_reasons,
      d.channel,d.channel_decision,d.status,d.canonical_template_id,d.canonical_locale,
      r.template_id as retained_template_id,r.locale as retained_locale
    from commercial_risk_channel_deliveries d join commercial_risk_channel_sources r on r.recipient_id=d.in_app_recipient_id
      and r.source_kind=d.source_kind and (r.organization_id,r.legal_entity_id)=(d.organization_id,d.legal_entity_id)
    where d.in_app_recipient_id=$1 and d.channel='Email'`, [receiptId]);
  assert.equal(rows.length,1);
  const [intent] = rows;
  assert.deepEqual([intent.source_kind,intent.account_id,intent.event_id,intent.operation_id,intent.recipient_reasons,
    intent.channel,intent.channel_decision,intent.status],
  [sourceKind,accountId,eventId,eventId,reasons,'Email','Required','Pending']);
  assert.equal(intent.canonical_template_id,intent.retained_template_id);
  assert.equal(intent.canonical_locale,intent.retained_locale);
}

export async function assertCommercialRiskEmailDispatch({pool,databaseUrl,identities,sourceKind,eventId,expected,events=[{eventId,expected}]}) {
  await withCommercialApi({databaseUrl,identities,runBackgroundWorkers:true,
    onServerError:message=>process.stderr.write(message)},async ({request})=>{
    const path = '/api/organization-setup/module-releases';
    const release = await request(path);
    assert.equal(release.status,200,JSON.stringify(release.body));
    const previous = release.body.decisions.find(decision=>decision.module==='notifications');
    if (!previous?.enabled) {
      const enabled = await request(path + '/notifications',{
        method:'PUT',body:{enabled:true,expectedRevision:previous?.revision ?? 0,evidence:'Synthetic commercial risk transport'},
      });
      assert.equal(enabled.status,201,JSON.stringify(enabled.body));
    }

    const eventIds = events.map(event=>event.eventId);
    const expectedAttempts = events.reduce((count,event)=>count+event.expected.length,0);
    const deadline = Date.now() + 68_000;
    let rows;
    do {
      rows = (await pool.query(`
        select d.event_id, d.account_id, d.channel_decision, d.status, d.operation_id, a.attempt, a.provider, a.outcome, a.code
        from commercial_risk_channel_deliveries d
        left join commercial_risk_channel_attempts a on a.delivery_id=d.id
        where d.source_kind=$1 and d.event_id=any($2::text[]) and d.channel='Email'
        order by d.event_id,d.account_id,a.attempt
      `,[sourceKind,eventIds])).rows;
      if (rows.length === expectedAttempts && rows.every(row=>['Accepted','Suppressed'].includes(row.status))) break;
      await delay(300);
    } while (Date.now() < deadline);
    for (const event of events) {
      const attempts = rows.filter(row=>row.event_id===event.eventId);
      assert.deepEqual(attempts.map(row=>[row.account_id,row.status,row.outcome,row.code]),
        [...event.expected].sort(([a],[b])=>a.localeCompare(b)), `${sourceKind} ${event.eventId} Email attempts`);
    }
    assert(rows.every(row=>row.channel_decision==='Required' && row.operation_id===row.event_id &&
      row.attempt===1 && row.provider==='mock'));
  });
}
