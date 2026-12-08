import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { setWorkApprovalContext, workApprovalOwner } from '../approvals/work-approval-service.mjs';
import { useReversalLifecycleAudit } from './reversal-lifecycle-audit.mjs';

const uuid = z.string().uuid();
const command = z.object({
  expectedOwnerKey: z.string().regex(/^[a-f0-9]{64}$/),
  requestId: uuid,
  policyId: uuid,
  inspectedState: z.enum(['Exported', 'Billed/Confirmed']),
}).strict();
const replacement = command.omit({inspectedState:true}).extend({
  reviewId:uuid, confirmationId:uuid.nullable(), replacementRequestId:uuid,
  expectedSequence:z.number().int().min(0).max(9), reason:z.string().trim().min(3).max(1000),
});
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode, code: 'REVERSAL_REVIEW' });
const fields = 'id,request_id as "requestId",policy_id as "policyId",confirmation_id as "confirmationId",reviewer_id as "reviewerId",reviewer_role as "reviewerRole",created_at as "createdAt"';

// Keep current readers usable during the populated 221-to-222 upgrade.
export const currentReversalReviewSql = alias => `not exists (
  select 1 from invoice_reversal_reviews successor where successor.request_id=${alias}.request_id
    and to_jsonb(successor)->>'supersedes_id'=${alias}.id::text)`;
export const reversalReviewStateSql = (reviewId, stages) => `(select case when bool_or(d.decision='Rejected') then 'Rejected'
  when count(*)=jsonb_array_length(${stages}) then 'Approved' else 'Pending' end
  from invoice_reversal_decisions d where d.review_id=${reviewId})`;

const reviewColumns = fields.split(',').map(column=>'s.'+column).join(',') + `,
  case when ${currentReversalReviewSql('s')} then ${reversalReviewStateSql('s.id',"p.definition->'stages'")}
    else 'Superseded' end as state,
  (select count(*)::int from invoice_reversal_decisions d where d.review_id=s.id) as sequence,
  case when to_jsonb(s)->>'supersedes_id' is not null then jsonb_build_object(
    'supersedesId',to_jsonb(s)->>'supersedes_id','replacementRequestId',to_jsonb(s)->>'replacement_request_id',
    'sequence',(to_jsonb(s)->>'replacement_sequence')::int,'reason',to_jsonb(s)->>'replacement_reason') end as replacement`;
const selectReview = `select ${reviewColumns} from invoice_reversal_reviews s
  join invoice_batch_approval_policies p on p.id=s.policy_id where s.request_id=$1`;
const readReview = async (c,requestId,clause,value) => {
  const row = (await c.query(selectReview+clause,value===undefined?[requestId]:[requestId,value])).rows[0];
  if (!row) return null;
  const {replacement:prior,...summary} = row;
  return prior ? {...summary,replacement:prior} : summary;
};

export function registerReversalReview(router, { path, handle, inspect, envelope, audit }) {
  const source = async (c, r, write) => {
    const data = await inspect(c, r, write);
    if (!data.existing) throw fail(404, 'Reversal request unavailable.');
    return data;
  };
  const canSubmit = async (c, r, row, existing) => existing.actorId === r.user.sub && existing.activeRole === r.user.activeRole &&
    (await c.query("select invoice_batch_approval_actor_valid($1,$2,$3,$4,'submitter') permitted",
      [row.organization_id, row.legal_entity_id, r.user.sub, r.user.activeRole])).rows[0].permitted;
  const requireRequester = async (c,r,{row,existing}) => {
    if (!await canSubmit(c,r,row,existing))
      throw fail(403,'The original requester needs current submission authority.');
  };
  const insert = async (c,r,data,input,prior = null) => {
    const {row,existing,artifact} = data;
    const lifecycleAudit = await useReversalLifecycleAudit(c);
    const id = randomUUID(), deliveryId = randomUUID();
    if (prior) await setWorkApprovalContext(c,r,id);
    const result = await c.query(
      `insert into invoice_reversal_reviews(id,organization_id,legal_entity_id,request_id,policy_id,confirmation_id,actor_id,
        active_role,reviewer_id,reviewer_role,delivery_id,operation_id
        ${prior ? ',supersedes_id,replacement_request_id,replacement_sequence,replacement_reason' : ''})
       select $1,$2,$3,$4,p.id,$6,$7,$8,(p.definition->'stages'->0->>'userId')::uuid,
        p.definition->'stages'->0->>'role',$9,$10${prior ? ',$12,$13,$14,$15' : ''} from invoice_batch_approval_policies p
       where p.id=$5 and p.organization_id=$2 and p.legal_entity_id=$3 and p.engagement_id=$11 returning ` + fields,
      [id,row.organization_id,row.legal_entity_id,existing.id,input.policyId,artifact.confirmation,r.user.sub,
        r.user.activeRole,deliveryId,r.operationId,row.engagement_id,
        ...(prior ? [prior.id,input.replacementRequestId,input.expectedSequence,input.reason] : [])],
    );
    const submitted = result.rows[0];
    if (!submitted) throw fail(409, 'Review policy unavailable.');
    const evidence = { requestId: submitted.requestId, policyId: submitted.policyId, confirmationId: submitted.confirmationId,
      reviewerId: submitted.reviewerId, reviewerRole: submitted.reviewerRole, deliveryId };
    const active = {...evidence,reviewId:id,lineId:existing.lineId,batchId:row.id,state:'Pending'};
    const action = prior ? 'Replace Invoice Correction Review' : existing.kind ? 'Submit Charge Adjustment' : 'Submit Full Line Reversal';
    const link = prior && {supersedesId:prior.id,replacementRequestId:input.replacementRequestId};
    await audit(c, r, {
      module:'Invoice Corrections',entityType:'Invoice Reversal Review',entityId:id,action,
      reason:prior ? input.reason : existing.reason,
      oldValue:prior ? {requestId:existing.id,reviewId:prior.id,state:'Pending',sequence:input.expectedSequence}
        : lifecycleAudit ? {requestId:existing.id,reviewId:null} : undefined,
      newValue:prior ? {...active,...link} : lifecycleAudit ? active : evidence,
      details:prior ? 'Replaced the inspected pending correction review and opened a new independent first stage.'
        : 'Submitted the retained reversal request to its first named reviewer.',
    });
    return prior ? {...submitted,state:'Pending',sequence:0,replacement:{...link,sequence:input.expectedSequence,reason:input.reason}} : submitted;
  };

  router.get(path + '/review', handle(false, async (c, r) => {
    const { row, artifact, existing } = await source(c,r,false);
    const review = await readReview(c,existing.id,` and ${currentReversalReviewSql('s')}`);
    const permitted = await canSubmit(c,r,row,existing);
    const {rows:[schema]} = await c.query("select to_regprocedure('public.lock_invoice_reversal_review_write(uuid)') is not null ready");
    const recovery = schema.ready && permitted && review?.state==='Pending' ? {confirmationId:artifact.confirmation} : null;
    return { ...(await envelope(c, r)), requestId: existing.id, review, canSubmit: permitted,
      ...(recovery ? {recovery} : {}) };
  }));

  router.get(path+'/review/history/:reviewId',handle(false,async(c,r)=>{
    const parsed=uuid.safeParse(r.params.reviewId);
    if (!parsed.success) throw fail(400,'Choose a retained correction review.');
    const {existing}=await source(c,r,false);
    const review=await readReview(c,existing.id,' and s.id=$2',parsed.data);
    if (!review || review.state!=='Superseded') throw fail(404,'Earlier correction review unavailable.');
    const {rows:decisions}=await c.query(`select sequence,actor_id as "actorId",active_role as "activeRole",
      reason,decision,created_at as "createdAt" from invoice_reversal_decisions where review_id=$1 order by sequence`,[review.id]);
    return {...(await envelope(c,r)),requestId:existing.id,review,decisions};
  }));

  router.post(path + '/review', handle(true, async (c, r) => {
    const parsed = command.safeParse(r.body);
    if (!parsed.success) throw fail(400, 'Inspect the request, billing state and reversal policy.');
    const d = parsed.data;
    if (d.expectedOwnerKey !== workApprovalOwner(r)) throw fail(409, 'Account or scope changed.');
    const data = await source(c,r,true);
    const { existing, artifact } = data;
    await requireRequester(c,r,data);
    if (existing.id !== d.requestId) throw fail(409, 'Reversal request changed.');
    const review = await readReview(c,existing.id," and to_jsonb(s)->>'supersedes_id' is null");
    if (review) {
      if (review.policyId !== d.policyId || (review.confirmationId ? 'Billed/Confirmed' : 'Exported') !== d.inspectedState)
        throw fail(409, 'A different submission is recorded. Read the original review.');
      return { ...(await envelope(c, r)), requestId: existing.id, review, replayed: true };
    }
    if ((artifact.confirmation ? 'Billed/Confirmed' : 'Exported') !== d.inspectedState)
      throw fail(409, 'Billing state changed. Inspect the batch again.');
    return { ...(await envelope(c,r)),requestId:existing.id,review:await insert(c,r,data,d),replayed:false };
  }, {sourceLock:true}));

  router.post(path+'/review/replacements',handle(true,async(c,r)=>{
    const parsed=replacement.safeParse(r.body);
    if (!parsed.success) throw fail(400,'Inspect the pending review, replacement policy and billing evidence, and give a reason.');
    const d=parsed.data;
    if (d.expectedOwnerKey!==workApprovalOwner(r)) throw fail(409,'Account or scope changed.');
    const data=await source(c,r,true);
    const {existing,artifact}=data;
    await requireRequester(c,r,data);
    if (existing.id!==d.requestId) throw fail(409,'Correction request changed.');
    const replay=await readReview(c,existing.id," and to_jsonb(s)->>'replacement_request_id'=$2",d.replacementRequestId);
    if (replay) {
      const prior=replay.replacement;
      if (prior.supersedesId!==d.reviewId || prior.sequence!==d.expectedSequence || prior.reason!==d.reason ||
          replay.policyId!==d.policyId || replay.confirmationId!==d.confirmationId)
        throw fail(409,'The original replacement differs. Read the retained correction review.');
      return {...(await envelope(c,r)),requestId:existing.id,review:replay,replayed:true};
    }
    const prior=await readReview(c,existing.id,' and s.id=$2',d.reviewId);
    if (!prior || prior.state!=='Pending' || prior.sequence!==d.expectedSequence || artifact.confirmation!==d.confirmationId)
      throw fail(409,'The inspected stage or billing evidence changed. Check the correction review again.');
    const {rows:[schema]}=await c.query("select to_regprocedure('public.lock_invoice_reversal_review_write(uuid)') is not null ready");
    if (!schema.ready) throw fail(409,'Correction review replacement requires the current database version.');
    return {...(await envelope(c,r)),requestId:existing.id,review:await insert(c,r,data,d,prior),replayed:false};
  },{sourceLock:true}));
}
