import {contractChargeSources} from '../invoice-drafts/contract-charge-sources.mjs';
import {visibleTmInvoiceBatches} from '../invoice-drafts/tm-batch-scope.mjs';
import {readTmPreRegistration} from '../commercial-tm/approved-work.mjs';

export const billingRegisterSources = [
  {source:'MILESTONE_ACCEPTANCE', model:'milestone', permission:'commercial.milestone_billing.view'},
  {source:'TM_SNAPSHOT', model:'time_and_materials', permission:'commercial.tm_billing.view'},
  ...contractChargeSources,
];

export const retainedBillingItemMatches = `item.event_id=ev.id and item.source_type=ev.source_type
  and item.organization_id=ev.organization_id and item.legal_entity_id=ev.legal_entity_id and item.version=ev.version`;

export const retainedBillingConfirmationExists = (lineMatch='') => `exists (
  select 1 from invoice_draft_occupancies occ
  join invoice_draft_lines line on line.id=occ.line_id and line.batch_id=occ.batch_id
    and line.item_id=item.id and line.item_version=item.version and line.event_id=ev.id
    and line.organization_id=ev.organization_id and line.legal_entity_id=ev.legal_entity_id
    and line.currency=ev.currency and line.amount=ev.amount
  join invoice_csv_artifacts art on art.batch_id=occ.batch_id
    and art.organization_id=ev.organization_id and art.legal_entity_id=ev.legal_entity_id
    and art.currency=ev.currency
  join invoice_batch_confirmations conf on conf.batch_id=occ.batch_id and conf.artifact_id=art.id
    and conf.organization_id=art.organization_id and conf.legal_entity_id=art.legal_entity_id
    and conf.artifact_version=art.version and conf.artifact_sha256=art.sha256
    and conf.currency=art.currency and conf.total=art.total
  where occ.item_id=item.id and occ.item_version=item.version ${lineMatch}
)`;

export const currentBillingConfirmationExists = `exists (
  select 1 from invoice_draft_occupancies occ
  join invoice_batch_confirmations conf on conf.batch_id=occ.batch_id
    and conf.organization_id=ev.organization_id and conf.legal_entity_id=ev.legal_entity_id
  where occ.item_id=item.id and occ.item_version=item.version
)`;

// Corrections inherit the original charge's pin. The T&M event retains the
// contract in its source references, while contract charges retain the ID directly.
export const retainedContractVersion = `case
  when ev.contract_id is distinct from original.contract_id or ev.currency is distinct from original.currency then null
  when kind.source='TM_SNAPSHOT' then (
    select case when count(*)=1 and bool_and(ref.value->>'entityId'=original.contract_id)
      then min(ref.value->>'contractVersionId') end
    from jsonb_array_elements(case when jsonb_typeof(original.billing_evidence->'references')='array'
      then original.billing_evidence->'references' else '[]'::jsonb end) ref
    where ref.value->>'entityType'='Contract'
  )
  else original.billing_evidence->>'contractVersionId'
end`;

export async function readClosureBillingCounts(client, req, engagementIds, projectId, buildEmployeeScopeWhere) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const args = [organizationId, legalEntityId, engagementIds, req.user.sub, req.user.activeRole, JSON.stringify(billingRegisterSources), projectId];
  const workerVisible = buildEmployeeScopeWhere(req, args, 'worker');
  const batchVisible = buildEmployeeScopeWhere(req, args, 'batch_worker');
  const {rows} = await client.query(`
    select kind.source, case when invoice_csv_actor_valid($1,$2,$4::uuid,$5,'view')
      and invoice_notice_actor_has($1,$2,$4::uuid,$5,kind.permission) then (
      with scoped as (
      select ev.currency,ev.amount,term.id as "contractVersionId",term.version as "contractVersion",
        case when item.id is null then 'missingRegistration'
          when ${retainedBillingConfirmationExists()} then 'confirmed'
          else 'awaitingConfirmation' end as state,
        ${currentBillingConfirmationExists} as has_confirmation
      from billing_eligibility_events ev
      left join approved_unbilled_items item on ${retainedBillingItemMatches}
      join billing_eligibility_events original on original.id=coalesce(ev.reverses_event_id,ev.id)
        and original.organization_id=ev.organization_id and original.legal_entity_id=ev.legal_entity_id
        and original.engagement_id=ev.engagement_id and original.source_type=kind.source
      left join commercial_contract_versions term on term.id=(${retainedContractVersion})
        and term.organization_id=original.organization_id and term.legal_entity_id=original.legal_entity_id
        and term.contract_id=original.contract_id and term.currency=ev.currency and term.model=kind.model
      where ev.organization_id=$1 and ev.legal_entity_id=$2 and ev.engagement_id=any($3::text[])
        and ev.source_type in (kind.source,'FULL_LINE_REVERSAL','CHARGE_ADJUSTMENT')
        and (kind.source<>'TM_SNAPSHOT' or exists (
          select 1 from commercial_tm_valuations v
          join work_submission_evidence sub on sub.id=v.submission_id
          join timesheets sheet on sheet.id=sub.timesheet_id
          join employees worker on worker.id=sheet.employee_id
          where v.id=original.snapshot_id and v.organization_id=original.organization_id
            and v.legal_entity_id=original.legal_entity_id and v.engagement_id=original.engagement_id
            and ($7::text is null or v.source_evidence->>'projectId'=$7)
            and (${workerVisible}) and ${visibleTmInvoiceBatches(batchVisible)}
        ))
      ), balances as (
        select currency,state,"contractVersionId","contractVersion",grouping("contractVersionId") as total,
          count(*)::int as count,
          trim_scale(coalesce(sum(amount) filter(where amount>0),0))::text as gross,
          trim_scale(coalesce(sum(amount) filter(where amount<0),0))::text as credits,
          trim_scale(sum(amount))::text as net,
          count(*) filter(where state='awaitingConfirmation' and has_confirmation)::int as "confirmationExceptions"
        from scoped
        group by grouping sets ((currency,state),(currency,state,"contractVersionId","contractVersion"))
      )
      select jsonb_build_object(
        'balances',coalesce(jsonb_agg(to_jsonb(balances)-array['total','contractVersionId','contractVersion']
          order by currency,state) filter(where total=1),'[]'::jsonb),
        'terms',coalesce(jsonb_agg(to_jsonb(balances)-'total'
          order by currency,"contractVersion" nulls last,state) filter(where total=0),'[]'::jsonb)
      ) from balances
    ) end as ledger
    from jsonb_to_recordset($6::jsonb) as kind(source text, model text, permission text)
    where kind.source='MILESTONE_ACCEPTANCE' or exists (
      select 1 from commercial_engagements e where e.organization_id=$1 and e.legal_entity_id=$2
        and e.id=any($3::text[]) and e.model=kind.model
    )
  `, args);
  const billingLedger = Object.fromEntries(rows.map(({source,ledger}) => [source,ledger?.balances ?? null]));
  const billingByContractVersion = Object.fromEntries(rows.map(({source,ledger}) => [source,ledger?.terms ?? null]));
  const unconfirmedBillingBalances = Object.fromEntries(rows.map(({source,ledger}) => [source,
    ledger?.balances.filter(({state})=>state==='awaitingConfirmation')
      .map(({currency,count,gross,credits,net})=>({currency,count,gross,credits,net})) ?? null,
  ]));
  const {MILESTONE_ACCEPTANCE: unconfirmedMilestoneItems, TM_SNAPSHOT: tmCount, ...unconfirmedContractItems} =
    Object.fromEntries(Object.entries(unconfirmedBillingBalances).map(([source,balances])=>[source,
      balances?.reduce((count,row)=>count+row.count,0) ?? null,
    ]));
  const tmBilling = tmCount === undefined ? null : {
    visibleUnconfirmedItems:tmCount,
    beforeRegistration:await readTmPreRegistration(client, req, engagementIds, projectId, buildEmployeeScopeWhere),
  };
  return {unconfirmedMilestoneItems, unconfirmedContractItems, tmBilling, unconfirmedBillingBalances, billingLedger,billingByContractVersion};
}
