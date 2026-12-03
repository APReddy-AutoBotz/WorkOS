import {retainedBillingConfirmationExists,retainedBillingItemMatches} from './closure-billing.mjs';

const committedLineConfirmed=retainedBillingConfirmationExists(
  'and occ.line_id=committed_line.id and occ.batch_id=committed_line.batch_id',
);

export async function readClosurePurchaseOrders(client,req,contractId) {
  const {organizationId,legalEntityId}=req.organizationScope;
  const {rows:[result]}=await client.query(`
    select case when invoice_notice_actor_has($1,$2,$4::uuid,$5,'commercial.contracts.manage')
      and invoice_notice_actor_has($1,$2,$4::uuid,$5,'commercial.purchase_orders.release') then (
      with released_orders as materialized (
        select po.id,po.contract_id,po.currency,po.value
        from commercial_purchase_orders po
        join commercial_purchase_order_releases rel on rel.purchase_order_id=po.id
          and rel.organization_id=po.organization_id and rel.legal_entity_id=po.legal_entity_id
        where po.organization_id=$1 and po.legal_entity_id=$2 and po.contract_id=$3
      ), retained_commitments as materialized (
        select po.id as order_id,committed_line.amount,receipt.id is not null as has_confirmation,
          case when receipt.id is not null then ${committedLineConfirmed} else false end as confirmed
        from released_orders po
        join commercial_po_line_commitments commitment on commitment.purchase_order_id=po.id
          and commitment.organization_id=$1 and commitment.legal_entity_id=$2
        join invoice_draft_lines committed_line on committed_line.id=commitment.line_id
          and committed_line.batch_id=commitment.batch_id
          and committed_line.organization_id=$1 and committed_line.legal_entity_id=$2
        left join invoice_batch_confirmations receipt on receipt.batch_id=commitment.batch_id
          and receipt.organization_id=$1 and receipt.legal_entity_id=$2
        left join invoice_draft_batches batch on batch.id=commitment.batch_id
          and batch.organization_id=$1 and batch.legal_entity_id=$2 and batch.contract_id=po.contract_id
        left join billing_eligibility_events ev on ev.id=committed_line.event_id
          and ev.organization_id=$1 and ev.legal_entity_id=$2 and ev.contract_id=batch.contract_id
          and ev.engagement_id=batch.engagement_id and ev.currency=po.currency
        left join approved_unbilled_items item on item.id=committed_line.item_id
          and item.version=committed_line.item_version and ${retainedBillingItemMatches}
        where not exists (
          select 1 from invoice_draft_cancellations cancelled where cancelled.batch_id=commitment.batch_id
            and cancelled.organization_id=$1 and cancelled.legal_entity_id=$2
        )
      ), per_order as (
        select order_id,sum(amount) as allocated,
          coalesce(sum(amount) filter(where confirmed),0) as consumed,
          coalesce(sum(amount) filter(where not confirmed),0) as committed,
          count(*) filter(where has_confirmation and not confirmed) as exception_count,
          coalesce(sum(amount) filter(where has_confirmation and not confirmed),0) as exception_amount
        from retained_commitments group by order_id
      ), by_currency as (
        select po.currency,count(*) filter(where usage.committed<>0) as committed_orders,
          sum(coalesce(usage.committed,0)) as committed,sum(coalesce(usage.consumed,0)) as consumed,
          sum(po.value-coalesce(usage.allocated,0)) as remaining,
          sum(coalesce(usage.exception_count,0)) as exception_count,
          sum(coalesce(usage.exception_amount,0)) as exception_amount
        from released_orders po left join per_order usage on usage.order_id=po.id
        group by po.currency
      )
      select jsonb_build_object(
        'committedOrders',coalesce(sum(committed_orders),0),
        'balances',coalesce(jsonb_agg(jsonb_build_object(
          'currency',currency,'committed',committed::text,'consumed',consumed::text,'remaining',remaining::text,
          'confirmationExceptions',jsonb_build_object('count',exception_count,'amount',exception_amount::text)
        ) order by currency),'[]'::jsonb))
      from by_currency
    ) end as balances
  `,[organizationId,legalEntityId,contractId,req.user.sub,req.user.activeRole]);
  return result.balances;
}
