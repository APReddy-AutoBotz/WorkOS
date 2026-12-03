export async function readApprovedCreditsAwaitingRegistration(client, req, engagementIds, projectId) {
  const {organizationId, legalEntityId}=req.organizationScope;
  const args=[organizationId, legalEntityId, req.user.sub, req.user.activeRole];
  const {rows:[{mode}]}=await client.query(`
    select case when invoice_csv_actor_valid($1,$2,$3::uuid,$4,'view')
      and invoice_notice_actor_has($1,$2,$3::uuid,$4,'commercial.invoice_drafts.prepare') then
      case when to_regprocedure('public.invoice_credit_source(uuid)') is not null then 'current'
           when to_regprocedure('public.full_line_reversal_source(uuid)') is not null then 'full_line'
      end
    end mode
  `,args);
  if (!mode) return null;
  const source=mode==='current'?'invoice_credit_source':'full_line_reversal_source';

  const {rows}=await client.query(`
    select credit.currency,count(*)::int count,trim_scale(sum(credit.amount))::text amount
    from invoice_draft_batches batch
    join invoice_draft_lines line on line.batch_id=batch.id
      and line.organization_id=batch.organization_id and line.legal_entity_id=batch.legal_entity_id
    join invoice_line_reversal_requests requested on requested.line_id=line.id
      and requested.organization_id=line.organization_id and requested.legal_entity_id=line.legal_entity_id
    join invoice_reversal_reviews review on review.request_id=requested.id
      and review.organization_id=requested.organization_id and review.legal_entity_id=requested.legal_entity_id
    cross join lateral public.${source}(review.id) credit
    where batch.organization_id=$1 and batch.legal_entity_id=$2 and batch.engagement_id=any($5::text[])
      and credit.organization_id=batch.organization_id and credit.legal_entity_id=batch.legal_entity_id
      and credit.engagement_id=batch.engagement_id and credit.original_event=line.event_id
      and not exists (
        select 1 from billing_eligibility_events issued
        where issued.reversal_decision_id=credit.final_decision
          and issued.organization_id=credit.organization_id and issued.legal_entity_id=credit.legal_entity_id
      )
      and not exists (
        select 1 from invoice_draft_lines member
        where member.batch_id=batch.id
          and invoice_source_line_visible($1,$2,batch.id,member.item_id,$3::uuid,$4) is not true
      )
      and ($6::text is null or line.source_type<>'TM_SNAPSHOT' or exists (
        select 1 from commercial_tm_valuations valuation
        where valuation.id=line.snapshot_id and valuation.organization_id=line.organization_id
          and valuation.legal_entity_id=line.legal_entity_id and valuation.engagement_id=batch.engagement_id
          and valuation.source_evidence->>'projectId'=$6
      ))
    group by credit.currency order by credit.currency
  `,[...args,engagementIds,projectId]);
  return rows;
}
