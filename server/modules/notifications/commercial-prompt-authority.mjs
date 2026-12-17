import {validateAmendment} from '../commercial-drafting/amendment-service.mjs';
import {CommercialDraftError} from '../commercial-drafting/contracts.mjs';

async function currentCandidate(client, [organizationId, legalEntityId], promptId) {
  const scope = [organizationId, legalEntityId];
  const {rows:[source]} = await client.query(`select p.candidate_id, c.stream_id
    from commercial_approval_prompts p join commercial_rate_candidates c on c.id = p.candidate_id
    where (p.organization_id, p.legal_entity_id, p.id) = ($1, $2, $3)`, [...scope, promptId]);
  if (!source) return false;
  await client.query('select pg_advisory_xact_lock(hashtext($1))', [`rate-candidate:${scope.join(':')}:${source.stream_id}`]);
  await client.query('select pg_advisory_xact_lock(hashtext($1))', [`candidate-owner:${scope.join(':')}:${source.candidate_id}`]);
  const {rows:[current]} = await client.query(`select 1 from commercial_approval_prompts p
    join commercial_rate_candidates c on c.id = p.candidate_id
    join commercial_candidate_owners o on o.id = p.owner_event_id
    join commercial_candidate_approval_policies ap on ap.id = p.policy_id
    where (p.organization_id, p.legal_entity_id, p.id) = ($1, $2, $3)
      and ap.effective_from <= (statement_timestamp() at time zone 'UTC')::date
      and not exists (select 1 from commercial_rate_candidates next
        where (next.organization_id, next.legal_entity_id, next.stream_id) = ($1, $2, c.stream_id) and next.sequence > c.sequence)
      and not exists (select 1 from commercial_candidate_owners next
        where (next.organization_id, next.legal_entity_id, next.candidate_id) = ($1, $2, c.id) and next.sequence > o.sequence)
      and not exists (select 1 from commercial_candidate_approval_policies next
        where (next.organization_id, next.legal_entity_id, next.candidate_id) = ($1, $2, c.id) and next.sequence > ap.sequence
          and next.effective_from <= (statement_timestamp() at time zone 'UTC')::date)
      and not exists (select 1 from commercial_rate_adoptions where candidate_id = c.id)
      and not exists (select 1 from commercial_candidate_approval_instances i
        where (i.candidate_id, i.owner_event_id, i.policy_id) = (c.id, o.id, ap.id))
      and commercial_approval_inbox_identity_valid($1,$2,c,c.actor_id,c.active_role)
      and commercial_approval_inbox_identity_valid($1,$2,c,o.owner_user_id,o.owner_role)`, [...scope, promptId]);
  return Boolean(current);
}

async function currentDraft(client, scope, draftId) {
  await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`commercial-lifecycle:${scope.join(':')}`]);
  const {rows:[draft]} = await client.query(`select d.*, p.entity_type, p.entity_id,
      case p.entity_type
        when 'ContractTerms' then contract_term_review_current(p, d)
        when 'TmValuationPolicy' then tm_valuation_policy_review_current(p, d)
        when 'PurchaseOrder' then d.owner_id = p.owner_user_id
          and po_release_review_owner_valid($1,$2,d.owner_id,p.owner_role,d.owner_employee_id)
          and exists (select 1 from commercial_purchase_orders po
            where (po.organization_id,po.legal_entity_id,po.id,po.created_by) = ($1,$2,p.entity_id,d.proposer_id))
          and not exists (select 1 from commercial_purchase_order_releases where purchase_order_id = p.entity_id)
          and po_release_review_terms($1,$2,p.entity_id) = d.after_terms
        else d.owner_employee_id = budget_approval_owner($1,$2,p.entity_type,p.entity_id)
          and po_release_review_owner_valid($1,$2,d.owner_id,p.owner_role,d.owner_employee_id)
      end as binding_current
    from budget_approval_drafts d join budget_approval_policies p on p.id = d.policy_id
    where (p.organization_id, p.legal_entity_id, d.id) = ($1, $2, $3)
      and p.id = budget_approval_current_policy($1,$2,p.entity_type,p.entity_id)
      and not exists (select 1 from budget_approval_transitions where draft_id = d.id)
      and not exists (
        select 1 from budget_approval_drafts other join budget_approval_transitions t on t.draft_id = other.id and t.sequence = 0
        where other.policy_id = p.id and other.witness = d.witness
          and not exists (select 1 from budget_approval_transitions last where last.draft_id = other.id
            and (last.outcome = 'Rejected' or last.sequence = jsonb_array_length(p.stages)))
      )`, [...scope, draftId]);
  if (!draft?.binding_current) return false;
  if (!['Engagement', 'Project'].includes(draft.entity_type)) return true;
  try {
    const preview = await validateAmendment(client, {
      organizationScope:{organizationId:scope[0], legalEntityId:scope[1]},
      user:{sub:draft.proposer_id, activeRole:draft.proposer_role},
    }, draft.entity_type, draft.entity_id, draft.command);
    return preview.witness === draft.witness && preview.preview.budgetReview?.required !== false;
  } catch (error) {
    if (error instanceof CommercialDraftError && error.statusCode < 500) return false;
    throw error;
  }
}

export async function commercialPromptActionStillRequired(client, intent) {
  const scope = [intent.organization_id, intent.legal_entity_id];
  const {rows:[receipt]} = await client.query(`select source_id from commercial_pre_submission_channel_sources
    where (organization_id, legal_entity_id, source_kind, recipient_id, event_id, user_id) = ($1,$2,$3,$4,$5,$6)`,
    [...scope, intent.source_kind, intent.in_app_recipient_id, intent.event_id, intent.account_id]);
  if (!receipt) return false;
  return intent.source_kind === 'CommercialPrompt'
    ? currentCandidate(client, scope, receipt.source_id)
    : currentDraft(client, scope, receipt.source_id);
}
