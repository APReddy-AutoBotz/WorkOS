import {createHash} from 'node:crypto';
import {z} from 'zod';
import {
  budgetApprovalEventIdentity, contractTermReviewEventIdentity, purchaseOrderReviewEventIdentity,
  tmValuationPolicyReviewEventIdentity,
} from '../../../shared/work-approval.mjs';
import {fail} from './contracts.mjs';
import {processRiskTransaction} from './fixed-fee-risk-worker.mjs';
import {enqueueOverdueApprovalNotices} from '../notifications/protected-approval-channel-queue.mjs';
import {commercialReviewDelegationAvailable} from './review-delegation.mjs';

const locale = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8}){0,4}$/;
export const commercialReviewNoticeSettings = z.object({
  locale:z.string().regex(locale),
  reminderLeadMinutes:z.number().int().positive().max(2147483647).optional(),
  escalation:z.object({userId:z.string().uuid().transform(id=>id.toLowerCase()),role:z.string().trim().min(1).max(80)}).strict().optional(),
  overdueTemplate:z.object({key:z.literal('approval.overdue_or_escalated'),
    subject:z.string().trim().min(1).max(200),body:z.string().trim().min(1).max(8000)}).strict().optional(),
}).strict().optional();

export async function validateCommercialReviewNotices(c, [organizationId,legalEntityId,kind,entityId], settings, duration) {
  if (!settings) return;
  const {rows:[{valid}]} = await c.query('select valid_commercial_review_stage_notices($1,$2) valid',[settings,duration??null]);
  if (!valid) fail(400,'COMMERCIAL_REVIEW_NOTICE_INVALID','Check the stage duration, reminder lead, locale and message.');
  if (settings.escalation) {
    const {userId,role}=settings.escalation;
    await c.query('select lock_commercial_candidate_identity($1,$2,$3,$4)',[organizationId,legalEntityId,userId,role]);
    const {rows:[{visible}]}=await c.query('select commercial_review_notice_reader($1,$2,$3,$4,$5,$6) visible',
      [organizationId,legalEntityId,kind,entityId,userId,role]);
    if (!visible) fail(403,'COMMERCIAL_REVIEW_ESCALATION_DENIED','The escalation account needs current read access to this source.');
  }
}

export function commercialReviewNoticeAudit(settings) {
  if (!settings) return null;
  const template=settings.overdueTemplate;
  return {locale:settings.locale,reminderLeadMinutes:settings.reminderLeadMinutes??null,escalation:settings.escalation??null,
    overdueTemplateDigest:template?createHash('sha256').update(JSON.stringify([template.key,template.subject,template.body])).digest('hex'):null};
}

async function timingReady(c) {
  return (await c.query("select to_regclass('public.commercial_review_stage_notice_events') is not null ready")).rows[0].ready;
}

export async function processCommercialReviewStageNotices(pool) {
  if (!await timingReady(pool)) return;
  for (let n=0;n<20;n++) {
    // The guards must observe decisions committed before the worker locks the legal entity.
    const processed=await processRiskTransaction(pool,async c=>{
      const {rows:[candidate]}=await c.query(`select clock.draft_id,clock.stage,kinds.kind,e.id as event_id,
        clock.organization_id,clock.legal_entity_id
        from commercial_review_stage_notice_clocks clock
        cross join (values ('Reminder'),('Overdue')) kinds(kind)
        left join commercial_review_stage_notice_events e on e.draft_id=clock.draft_id and e.stage=clock.stage and e.kind=kinds.kind
        left join lateral (select a.attempt,a.failure,a.created_at from commercial_review_stage_notice_attempts a
          where a.event_id=e.id order by a.attempt desc limit 1) last on true
        where coalesce((to_jsonb(clock)->>'withdrawn')::boolean,false) is false
          and (commercial_review_stage_notice_eligible(clock,kinds.kind,statement_timestamp())
          or (e.id is not null and kinds.kind='Overdue'))
          and (last.attempt is null or (last.failure is not null and statement_timestamp()>=last.created_at
            + interval '1 minute'*power(2,least(last.attempt-1,6))))
        order by clock.due_at,clock.draft_id,clock.stage,kinds.kind limit 1`);
      if (!candidate) return false;
      const scopeKey=`commercial-lifecycle:${candidate.organization_id}:${candidate.legal_entity_id}`;
      const {rows:[{locked}]}=await c.query('select pg_try_advisory_xact_lock(hashtextextended($1,0)) locked',[scopeKey]);
      if (!locked) return false;
      const {rows:[stage]}=await c.query(`select coalesce((to_jsonb(clock)->>'withdrawn')::boolean,false) withdrawn
        from commercial_review_stage_notice_clocks clock where (clock.draft_id,clock.stage)=($1,$2)`,
        [candidate.draft_id,candidate.stage]);
      if (!stage || stage.withdrawn) return true;
      const created=candidate.event_id?null:await c.query(`insert into commercial_review_stage_notice_events(draft_id,stage,kind)
        values($1,$2,$3) on conflict (draft_id,stage,kind) do nothing returning id`,
      [candidate.draft_id,candidate.stage,candidate.kind]);
      const eventId=candidate.event_id??created?.rows[0]?.id;
      if (eventId) {
        await c.query('insert into commercial_review_stage_notice_attempts(event_id) values($1)',[eventId]);
        if (candidate.kind === 'Overdue') await enqueueOverdueApprovalNotices(c,'CommercialReview',eventId);
      }
      return true;
    },{readCommitted:true});
    if (!processed) break;
  }
}

export async function commercialReviewStageNoticeHistory(c,draftId) {
  return (await c.query(`select clock.stage,clock.due_at as "dueAt",e.kind,coalesce(last.attempt,0) attempts,
    case when last.attempt is not null and last.failure is null then 'Delivered'
      when e.kind='Reminder' and not commercial_review_stage_notice_eligible(clock,e.kind,statement_timestamp()) then 'Expired'
      when last.failure='RECIPIENT_UNAVAILABLE' then 'Recipient unavailable'
      when last.failure='TEMPLATE_UNAVAILABLE' then 'Template unavailable' else 'Pending' end status
    from commercial_review_stage_notice_clocks clock
    join commercial_review_stage_notice_events e on (e.draft_id,e.stage)=(clock.draft_id,clock.stage)
    left join lateral (select a.attempt,a.failure from commercial_review_stage_notice_attempts a
      where a.event_id=e.id order by a.attempt desc limit 1) last on true
    where clock.draft_id=$1 order by clock.stage,e.kind desc`,[draftId])).rows;
}

const noticeIdentity = {
  Engagement:['budget-approval',budgetApprovalEventIdentity],
  Project:['budget-approval',budgetApprovalEventIdentity],
  PurchaseOrder:['purchase-order-review',purchaseOrderReviewEventIdentity],
  ContractTerms:['contract-term-review',contractTermReviewEventIdentity],
  TmValuationPolicy:['tm-valuation-policy-review',tmValuationPolicyReviewEventIdentity],
};

export async function commercialReviewStageNoticeInboxRows(c,req,after,id) {
  if (!await timingReady(c)) return [];
  const delegation=await commercialReviewDelegationAvailable(c)
    ? `and (('escalation_target'=any(r.reasons) and ($1,$6)=(clock.escalation_id,clock.escalation_role))
      or ('current_stage_approver'=any(r.reasons) and $6=clock.approver_role
        and ($1=clock.approver_id or $1=commercial_review_stage_delegate(clock.draft_id,clock.stage,statement_timestamp()))))` : '';
  const {rows}=await c.query(`select r.id,e.id as "operationId",e.draft_id as "draftId",
    e.stage as "transitionSequence",e.kind as "noticeKind",clock.entity_type as "sourceType",clock.entity_id as "sourceId",
    r.locale,r.title,r.body,r.reasons,r.id as "deliveryId",a.created_at as "createdAt",rd.read_at as "readAt"
    from commercial_review_stage_notice_receipts r
    join commercial_review_stage_notice_events e on e.id=r.event_id
    join commercial_review_stage_notice_clocks clock on (clock.draft_id,clock.stage)=(e.draft_id,e.stage)
    join commercial_review_stage_notice_attempts a on (a.event_id,a.attempt)=(r.event_id,r.attempt) and a.failure is null
    left join commercial_review_stage_notice_reads rd on rd.recipient_id=r.id and rd.user_id=r.user_id
    where r.user_id=$1 and (clock.organization_id,clock.legal_entity_id)=($2,$3) and $6=any(r.roles)
      and ($4::uuid is null or r.id>$4) and ($5::uuid is null or r.id=$5)
      and ($5::uuid is not null or e.kind<>'Reminder' or coalesce((to_jsonb(clock)->>'withdrawn')::boolean,false) is false)
      and commercial_review_notice_reader($2,$3,clock.entity_type,clock.entity_id,$1,$6)
      ${delegation}
    order by r.id limit 21`,[req.user.sub,req.organizationScope.organizationId,req.organizationScope.legalEntityId,
    after,id,req.user.activeRole]);
  return rows.map(({noticeKind,...row})=>{
    const [kind,identity]=noticeIdentity[row.sourceType];
    const reminder=noticeKind==='Reminder';
    const eventKey=reminder?'approval.action_required':'approval.overdue_or_escalated';
    return {...row,kind,eventKey,eventId:identity(row.draftId,row.transitionSequence,eventKey,row.operationId),
      policyClass:reminder?'ACTION_REQUIRED':'CONTROL_MANDATORY',templateVersion:1,channelDecision:'Required',
      deliveryStatus:'Delivered',...(reminder?{reminder:true}:{})};
  });
}
