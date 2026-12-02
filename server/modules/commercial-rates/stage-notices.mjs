import { processRiskTransaction } from '../commercial-drafting/fixed-fee-risk-worker.mjs';
import {enqueueOverdueApprovalNotices} from '../notifications/protected-approval-channel-queue.mjs';

async function timingReady(c) {
  return (await c.query("select to_regclass('public.commercial_stage_notice_events') is not null as ready")).rows[0].ready;
}

export async function processCommercialStageNotices(pool) {
  if (!await timingReady(pool)) return;
  for (let n = 0; n < 20; n++) {
    const processed = await processRiskTransaction(pool, async c => {
      const { rows: [candidate] } = await c.query(`select clock.action_id,kinds.kind,e.id as event_id
        from commercial_stage_notice_clocks clock join commercial_candidate_approval_instances i on i.id=clock.instance_id
        cross join (values ('Reminder'),('Overdue')) kinds(kind)
        left join commercial_stage_notice_events e on e.action_id=clock.action_id and e.kind=kinds.kind
        left join lateral (select a.attempt,a.failure,a.created_at from commercial_stage_notice_attempts a
          where a.event_id=e.id order by a.attempt desc limit 1) last on true
        where (commercial_stage_notice_eligible(clock,kinds.kind,statement_timestamp())
          or (e.id is not null and kinds.kind='Overdue'))
          and (last.attempt is null or (last.failure is not null and statement_timestamp()>=last.created_at
            +interval '1 minute'*power(2,least(last.attempt-1,6))))
        order by clock.due_at,clock.action_id,kinds.kind limit 1 for update of i skip locked`);
      if (!candidate) return false;
      const inserted = candidate.event_id ? null : await c.query(
        `insert into commercial_stage_notice_events(action_id,kind) values($1,$2)
         on conflict (action_id,kind) do nothing returning id`, [candidate.action_id,candidate.kind]);
      const eventId = candidate.event_id ?? inserted?.rows[0]?.id;
      if (eventId) {
        await c.query('insert into commercial_stage_notice_attempts(event_id) values($1)', [eventId]);
        if (candidate.kind === 'Overdue') await enqueueOverdueApprovalNotices(c,'CommercialCandidate',eventId);
      }
      return true;
    });
    if (!processed) break;
  }
}

export async function commercialStageNoticeHistory(c, instanceId) {
  if (!await timingReady(c)) return [];
  return (await c.query(`select clock.stage,clock.due_at as "dueAt",e.kind,coalesce(last.attempt,0) as attempts,
    case when last.attempt is not null and last.failure is null then 'Delivered'
      when e.kind='Reminder' and not commercial_stage_notice_eligible(clock,e.kind,statement_timestamp()) then 'Expired'
      when last.failure is not null then 'Recipient unavailable' else 'Pending' end as status
    from commercial_stage_notice_clocks clock join commercial_stage_notice_events e on e.action_id=clock.action_id
    left join lateral (select a.attempt,a.failure from commercial_stage_notice_attempts a where a.event_id=e.id
      order by a.attempt desc limit 1) last on true
    where clock.instance_id=$1 order by clock.stage,e.kind desc`, [instanceId])).rows;
}

export async function commercialStageNoticeInbox(c, r, parameters, delegated) {
  if (!await timingReady(c)) return [];
  const visibility = delegated
    ? "and (not ('current_stage_approver'=any(rec.reasons)) or commercial_delegated_notice_visible(i,action.stage,rec.user_id,$6))"
    : '';
  return (await c.query(`select 'commercial-candidate-approval' kind,rec.id,i.id as "instanceId",
    i.candidate_id as "candidateId",action.transition_sequence as "transitionSequence",
    'commercial-candidate-approval/'||i.id||'/'||action.transition_sequence||'/'||message.key||'/'||message.operation as "eventId",
    message.key as "eventKey",message.class as "policyClass",rec.template_id as "templateId",message.operation as "operationId",
    rec.locale,rec.title,rec.body,rec.reasons,'Required' as "channelDecision",rec.id as "deliveryId",
    'Delivered' as "deliveryStatus",a.created_at as "createdAt",rd.read_at as "readAt",e.kind='Reminder' as reminder
    from commercial_stage_notice_receipts rec
    join commercial_stage_notice_events e on e.id=rec.event_id
    join commercial_stage_notice_attempts a on a.event_id=rec.event_id and a.attempt=rec.attempt
    join commercial_candidate_approval_events action on action.id=e.action_id
    join commercial_candidate_approval_instances i on i.id=action.instance_id
    join commercial_rate_candidates candidate on candidate.id=i.candidate_id and candidate.organization_id=i.organization_id
      and candidate.legal_entity_id=i.legal_entity_id
    cross join lateral (select case when e.kind='Reminder' then 'approval.action_required' else 'approval.overdue_or_escalated' end as key,
      case when e.kind='Reminder' then 'reminder' else 'deadline' end as operation,
      case when e.kind='Reminder' then 'ACTION_REQUIRED' else 'CONTROL_MANDATORY' end as class) message
    left join commercial_stage_notice_reads rd on rd.recipient_id=rec.id and rd.user_id=rec.user_id
    where rec.user_id=$1 and i.organization_id=$2 and i.legal_entity_id=$3 and ($4::uuid is null or rec.id>$4)
      and ($5::uuid is null or rec.id=$5) and commercial_stage_notice_reader(candidate,rec.user_id,$6) ${visibility}
    order by rec.id limit 21`, [...parameters,r.user.activeRole])).rows.map(({reminder,...notice}) =>
    reminder ? {...notice,reminder:true} : notice);
}
