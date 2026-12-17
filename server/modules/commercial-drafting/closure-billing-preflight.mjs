import {billingRegisterSources, currentBillingConfirmationExists, retainedBillingConfirmationExists,
  retainedBillingItemMatches, retainedContractVersion} from './closure-billing.mjs';

// The correction writer stores partial adjustments in the same line and batch
// family as full reversals. The event and register still retain the exact kind.
export const confirmedRegisterItem = retainedBillingConfirmationExists(`
  and line.source_type=case when ev.source_type='CHARGE_ADJUSTMENT' then 'FULL_LINE_REVERSAL' else ev.source_type end
  and conf.source_type=line.source_type`);

export const retainedTmProjectBinding = `
  left join commercial_tm_valuations valuation on original.source_type='TM_SNAPSHOT' and valuation.id=original.snapshot_id
    and valuation.organization_id=original.organization_id and valuation.legal_entity_id=original.legal_entity_id
    and valuation.engagement_id=original.engagement_id
  left join commercial_project_bindings binding on binding.id=valuation.source_evidence->>'bindingId'
    and binding.project_id=valuation.source_evidence->>'projectId' and binding.engagement_id=original.engagement_id
    and binding.organization_id=original.organization_id and binding.legal_entity_id=original.legal_entity_id`;

// The caller has already verified entity-wide project and worker access and
// taken the lifecycle lock. Finance authority is checked separately here.
export async function readClosureBillingRegisterDependencies(client, req, engagementIds, projectId) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const {rows} = await client.query(`
    with engagements as materialized (
      select id, model, contract_id, client_id from commercial_engagements
      where organization_id=$1 and legal_entity_id=$2 and id=any($3::text[])
    ), kinds as materialized (
      select * from jsonb_to_recordset($6::jsonb) as kind(source text, model text, permission text)
    )
    select case when invoice_csv_actor_valid($1,$2,$4::uuid,$5,'view') is true
      and not exists (
        select 1 from kinds kind
        where exists(select 1 from engagements where model=kind.model)
          and invoice_notice_actor_has($1,$2,$4::uuid,$5,kind.permission) is not true
      ) then (
      with evidence as (
        select item.id is null as missing_item,
          ${confirmedRegisterItem} as confirmed,
          ${currentBillingConfirmationExists} as has_confirmation,
          (kind.source is null or term.id is null or ev.contract_id is distinct from e.contract_id
            or ev.client_id is distinct from e.client_id or ev.client_id is distinct from original.client_id
            or (kind.source='TM_SNAPSHOT' and binding.id is null)) as unverified_source
        from billing_eligibility_events ev
        join engagements e on e.id=ev.engagement_id
        left join billing_eligibility_events original on original.id=coalesce(ev.reverses_event_id,ev.id)
          and original.organization_id=ev.organization_id and original.legal_entity_id=ev.legal_entity_id
          and original.engagement_id=ev.engagement_id and original.reverses_event_id is null
        left join kinds kind on kind.source=original.source_type and kind.model=e.model
        left join commercial_contract_versions term on term.id=(${retainedContractVersion})
          and term.organization_id=original.organization_id and term.legal_entity_id=original.legal_entity_id
          and term.contract_id=original.contract_id and term.currency=ev.currency and term.model=kind.model
        ${retainedTmProjectBinding}
        left join approved_unbilled_items item on ${retainedBillingItemMatches}
        where ev.organization_id=$1 and ev.legal_entity_id=$2
          and ($7::text is null or kind.source is distinct from 'TM_SNAPSHOT'
            or binding.project_id is null or binding.project_id=$7)
      )
      select array_remove(array[
        case when bool_or(missing_item) then 'missingRegisterItem' end,
        case when bool_or(not missing_item and not confirmed and not has_confirmation) then 'awaitingBillingConfirmation' end,
        case when bool_or(not missing_item and not confirmed and has_confirmation) then 'billingConfirmationMismatch' end,
        case when bool_or(unverified_source) then 'unverifiedBillingSource' end
      ],null) from evidence
    ) end as blockers`, [organizationId,legalEntityId,engagementIds,req.user.sub,req.user.activeRole,
    JSON.stringify(billingRegisterSources),projectId]);
  return rows[0].blockers;
}
