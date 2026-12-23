-- Reuse the statement plan across invoice lines. Evaluate the full migration 240
-- predicate for the current statement snapshot, including caller and owner access.
create or replace function milestone_invoice_item_current(b invoice_draft_batches,item_uuid uuid,who uuid,held_role text)
returns boolean language plpgsql stable security invoker as $$
begin
 return exists(
  select 1 from approved_unbilled_items item
  join billing_eligibility_events ev on ev.id=item.event_id and ev.source_type=item.source_type
  join milestone_billing_instances i on i.id=ev.milestone_instance_id
  join milestone_billing_transitions t on t.id=ev.milestone_decision_id and t.instance_id=i.id
  join milestone_billing_policies p on p.id=i.policy_id
  join commercial_milestones m on m.id=i.milestone_id and m.organization_id=i.organization_id and m.legal_entity_id=i.legal_entity_id
  join commercial_engagements e on e.id=i.engagement_id and e.organization_id=i.organization_id and e.legal_entity_id=i.legal_entity_id
  where item.id=item_uuid and item.version=1 and item.source_type='MILESTONE_ACCEPTANCE'
   and item.organization_id=b.organization_id and item.legal_entity_id=b.legal_entity_id
   and ev.organization_id=b.organization_id and ev.legal_entity_id=b.legal_entity_id
   and i.organization_id=b.organization_id and i.legal_entity_id=b.legal_entity_id
   and ev.client_id=b.client_id and ev.contract_id=b.contract_id and ev.engagement_id=b.engagement_id and ev.currency=b.currency
   and b.period_basis='ELIGIBLE_DATE' and ev.eligible_on between b.period_start and b.period_end
   and ev.amount=m.amount and ev.currency=m.currency and m.engagement_id=i.engagement_id
   and t.decision='Approved' and t.sequence=jsonb_array_length(p.definition->'stages')
   and not exists(select 1 from milestone_billing_invalidations z where z.instance_id=i.id)
   and milestone_billing_review_source_current(i)
   and milestone_billing_actor_valid(b.organization_id,b.legal_entity_id,who,held_role,'viewer')
   and milestone_billing_actor_valid(b.organization_id,b.legal_entity_id,b.owner_user_id,b.owner_role,'viewer')
   and ev.billing_evidence=milestone_billing_event_evidence(i,t.id)
 );
end
$$;
