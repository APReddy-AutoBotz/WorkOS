import { commercialStageNoticeInbox } from './stage-notices.mjs';
import { commercialDelegationAvailable } from './delegation.mjs';

export const setCommercialApprovalContext = (c, r) =>
  c.query("select set_config('workos.commercial_approval_context',$1,true)", [
    JSON.stringify({
      actorId: r.user.sub,
      activeRole: r.user.activeRole,
      operationId: r.operationId,
      organizationId: r.organizationScope.organizationId,
      legalEntityId: r.organizationScope.legalEntityId,
      instanceId: null,
    }),
  ]);
export const commercialApprovalInboxRows = async (c, r, { after = null, id = null, completionReceipt = false } = {}) => {
  if (!(await c.query("select to_regclass('public.commercial_candidate_approval_recipients') t")).rows[0]?.t)
    return [];
  const completionOnly = completionReceipt && id;
  const parameters = [r.user.sub, r.organizationScope.organizationId, r.organizationScope.legalEntityId, after, id];
  const delegated = await commercialDelegationAvailable(c);
  const delegatedVisibility = delegated
    ? "and (e.event_key<>'approval.action_required' or commercial_delegated_notice_visible(i,e.stage,rec.user_id,$6))"
    : '';
  const completionScope = completionOnly ? `and exists(
    select from commercial_rate_candidates candidate where candidate.id=i.candidate_id
      and commercial_approval_inbox_identity_valid(i.organization_id,i.legal_entity_id,candidate,$1,$6)
  )` : '';
  const original = (
    await c.query(
      `select 'commercial-candidate-approval' kind,rec.id,rec.event_id "eventId",i.id "instanceId",i.candidate_id "candidateId",e.transition_sequence "transitionSequence",e.event_key "eventKey",e.policy_class "policyClass",e.policy_id "templateId",e.operation_id "operationId",e.locale,e.title,e.body,rec.reasons,rec.channel_decision "channelDecision",d.id "deliveryId",d.status "deliveryStatus",e.created_at "createdAt",rd.read_at "readAt" from commercial_candidate_approval_recipients rec join commercial_candidate_approval_events e on e.id=rec.event_id join commercial_candidate_approval_instances i on i.id=e.instance_id ${completionOnly ? 'left join' : 'join'} commercial_candidate_approval_deliveries d on d.recipient_id=rec.id left join commercial_candidate_approval_reads rd on rd.recipient_id=rec.id and rd.user_id=rec.user_id where rec.user_id=$1 and i.organization_id=$2 and i.legal_entity_id=$3 and ${completionOnly ? "e.event_key='approval.completed'" : 'rec.in_app'} and ($4::uuid is null or rec.id>$4) and ($5::uuid is null or rec.id=$5) ${delegatedVisibility} ${completionScope} order by rec.id limit 21`,
      delegated || completionOnly ? [...parameters,r.user.activeRole] : parameters,
    )
  ).rows;
  if (completionOnly) return original;
  return [...original,...await commercialStageNoticeInbox(c,r,parameters,delegated)];
};
