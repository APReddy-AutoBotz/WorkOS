import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {recordAuditEvent} from '../../server/modules/audit/audit-record.mjs';
import {purchaseOrderRelease} from '../../server/modules/commercial-drafting/purchase-order-release.mjs';
import {addUtcDays,amendmentContractInput,amendmentEngagementInput,amendmentPost} from './commercial-amendments-test.mjs';

export async function seedExpiredPurchaseOrder({pool,request,ids,scope,today}) {
  const endsOn=addUtcDays(today,-1);
  const contract=await amendmentPost(request,'/contracts',amendmentContractInput('SYN-PO-EXPIRY-CONTRACT',{
    startsOn:endsOn,effectiveFrom:endsOn,endsOn:today,model:'time_and_materials',currency:'USD',
  }));
  const engagement=await amendmentPost(request,'/engagements',amendmentEngagementInput('SYN-PO-EXPIRY-ENGAGEMENT',contract,{
    startsOn:today,endsOn:today,ownerId:scope.ownerId,
  }));
  const contractVersionId=contract.versions[0].id;
  const order=await amendmentPost(request,'/purchase-orders',{
    number:'SYN-PO-EXPIRY',contractId:contract.id,contractVersionId,startsOn:endsOn,endsOn,
    value:'100',currency:'USD',warningThresholdPercent:'80',reason:'Synthetic unused historical order',
  });
  const context=(identity,params={})=>{
    const operationId=randomUUID();
    return {params,organizationScope:scope,operationId,correlationId:operationId,
      headers:{'x-organization-id':scope.organizationId,'x-legal-entity-id':scope.legalEntityId},
      user:{sub:identity.id,activeRole:identity.role,username:identity.username}};
  };
  const client=await pool.connect();
  try {
    await client.query('begin');
    // Simulate the last in-force UTC day only inside the historical writer transaction.
    await client.query('create schema journey_purchase_order_clock');
    await client.query(`create function journey_purchase_order_clock.now() returns timestamptz language sql stable
      as $$select current_setting('workos_test.purchase_order_history_instant')::timestamptz$$`);
    await client.query(`create function journey_purchase_order_clock.clock_timestamp() returns timestamptz language sql volatile
      as $$select journey_purchase_order_clock.now()$$`);
    await client.query("select set_config('workos_test.purchase_order_history_instant',$1,true)",[endsOn+'T12:00:00Z']);
    await client.query('set local search_path=journey_purchase_order_clock,public,pg_catalog');
    const activation=context(ids.manager);
    const {rows:[history]}=await client.query(`insert into commercial_lifecycle_events
      (organization_id,legal_entity_id,entity_type,entity_id,sequence,state,effective_on,contract_id,contract_version_id,
       after_value,reason,actor_id,active_role,correlation_id,operation_id)
      values($1,$2,'Contract',$3,1,'Active',$4,$3,$5,jsonb_build_object('state','Active'),'Synthetic opening history',$6,$7,$8,$8)
      returning id`,[scope.organizationId,scope.legalEntityId,contract.id,endsOn,contractVersionId,
      ids.manager.id,ids.manager.role,activation.operationId]);
    await recordAuditEvent(client,activation,{module:'Commercial Lifecycle',action:'Append Lifecycle',entityType:'Contract',
      entityId:contract.id,newValue:{commercialEventId:history.id,snapshot:'after'},
      details:'Synthetic historical contract activation.',reason:'Synthetic opening history'});
    const release=await purchaseOrderRelease(client,context(ids.requester,{id:order.id}),{
      contractVersionId,approvalReference:'SYN-PO-EXPIRY-AUTHORIZED',reason:'Release the synthetic order on its inclusive end date',
    },recordAuditEvent);
    assert.equal(release.release.actorId,ids.requester.id);
    await client.query('set constraints all immediate');
    await client.query('drop function journey_purchase_order_clock.clock_timestamp()');
    await client.query('drop function journey_purchase_order_clock.now()');
    await client.query('drop schema journey_purchase_order_clock');
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {client.release();}
  return {order,engagement};
}
