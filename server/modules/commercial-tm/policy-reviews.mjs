import {z} from 'zod';
import {tmValuationPolicyReviewEventIdentity} from '../../../shared/work-approval.mjs';
import {fail} from '../commercial-drafting/contracts.mjs';
import {registerStagedCommercialSourceReview} from '../commercial-drafting/staged-commercial-source-review.mjs';
import {tmValuationReadPermissions} from './approved-work.mjs';

export const tmPolicyReviewKind='TmValuationPolicy';
const scope=r=>[r.organizationScope.organizationId,r.organizationScope.legalEntityId];
const reviewScope=r=>[...scope(r),r.params.id];

export function lockTmPolicyReview(c,r) {
  return c.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`commercial-lifecycle:${scope(r).join(':')}`]);
}

export async function effectiveTmPolicyReview(c,r,engagementId) {
  const {rows:[schema]}=await c.query("select to_regclass('public.tm_valuation_policy_review_notices') is not null ready");
  if (!schema.ready) return {};
  const {rows:[record]}=await c.query('select budget_approval_current_policy($1,$2,$3,$4) id',
    [...scope(r),tmPolicyReviewKind,engagementId]);
  return record.id?{publicationReviewPolicyId:record.id}:{};
}

async function readSource(c,r) {
  const {rows:[source]}=await c.query(`select owner_id,currency,(clock_timestamp() at time zone 'UTC')::date::text today
    from commercial_engagements where (organization_id,legal_entity_id,id)=($1,$2,$3)
      and model='time_and_materials' and origin='manual' and contract_id is not null`,reviewScope(r));
  if (!source) fail(404,'TM_SOURCE_UNAVAILABLE','The governed T&M engagement is unavailable.');
  return source;
}

async function evidence(c,r,command,source) {
  const {rows:[prior]}=await c.query(`select id,sequence,effective_from::text "effectiveFrom",definition
    from commercial_tm_policy_versions where (organization_id,legal_entity_id,engagement_id)=($1,$2,$3)
    order by sequence desc limit 1`,reviewScope(r));
  if ((prior?.id??null)!==command.expectedLatestId || command.effectiveFrom<source.today ||
      (prior && command.effectiveFrom<=prior.effectiveFrom) || command.definition.currency!==source.currency) {
    fail(409,'TM_POLICY_REVIEW_STALE','Reload the current valuation policy and select a prospective effective date in the engagement currency.');
  }
  return {before:prior??{},after:{effectiveFrom:command.effectiveFrom,definition:command.definition}};
}

export function registerTmPolicyReviews(router,handle,audit,{policyCommand,publishPolicy,ownerKey}) {
  const proposalSchema=z.object({draftId:z.string().uuid(),expectedPolicyId:z.string().uuid(),
    policy:policyCommand.omit({expectedOwnerKey:true,engagementId:true})}).strict();
  registerStagedCommercialSourceReview(router,handle,audit,{
    kind:tmPolicyReviewKind,path:'/engagements/:id/valuation-policy-reviews',
    configure:'commercial.tm_policy_reviews.configure',decidePermission:'commercial.tm_policy_reviews.decide',
    finalPermission:'commercial.contracts.manage',finalAction:'publish',appliedIdField:'publishedPolicyId',finalSchema:z.object({}).strict(),
    label:'T&M Valuation Policy Review',errorPrefix:'TM_POLICY_REVIEW',eventIdentity:tmValuationPolicyReviewEventIdentity,
    proposerPermissions:[...tmValuationReadPermissions,'commercial.tm_valuation.create'],reviewerPermissions:tmValuationReadPermissions,
    ownerWorker:async(c,r)=>(await readSource(c,r)).owner_id,
    readSource,canPropose:()=>true,proposalSchema,proposalCommand:({policy})=>policy,reason:command=>command.reason,evidence,
    join:'left join commercial_tm_policy_versions v on v.policy_review_id=d.id',
    linkedColumns:'v.id published_version_id',
    reviewFields:(r,row)=>({engagementId:r.params.id,previousPolicy:row.before_terms,publishedPolicyId:row.published_version_id??null}),
    finalize:async(c,r,row,_input,_audit,status)=>{
      if (status==='Applied') return {publishedPolicyId:row.published_version_id};
      const result=await publishPolicy(c,r,{...row.command,engagementId:r.params.id,expectedOwnerKey:ownerKey(r)},row.id);
      return {publishedPolicyId:result.policy.id};
    },
  });
}
