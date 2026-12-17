import {z} from 'zod';
import {contractTermReviewEventIdentity} from '../../../shared/work-approval.mjs';
import {appendContractSchema,fail} from './contracts.mjs';
import {appendContractVersion,getContract,prepareContractRevision} from './service.mjs';
import {registerStagedCommercialSourceReview} from './staged-commercial-source-review.mjs';

const kind='ContractTerms';
const proposalSchema=z.object({draftId:z.string().uuid(),expectedPolicyId:z.string().uuid(),revision:appendContractSchema}).strict();
const scope=r=>[r.organizationScope.organizationId,r.organizationScope.legalEntityId,r.params.id];

async function readSource(c,r) {
  const {rows:[record]}=await c.query(`select (clock_timestamp() at time zone 'UTC')::date::text today
    from commercial_contracts where (organization_id,legal_entity_id,id)=($1,$2,$3)`,scope(r));
  if (!record) fail(404,'COMMERCIAL_NOT_FOUND','The scoped contract was not found.');
  return record;
}

function evidenceTerms(terms) {
  const [whole,fraction='']=terms.value.split('.');
  return {name:terms.name,model:terms.model,effectiveFrom:terms.effectiveFrom,startsOn:terms.startsOn,endsOn:terms.endsOn,
    currency:terms.currency,value:whole+'.'+fraction.padEnd(4,'0'),billingTerms:terms.billingTerms,documents:terms.documents,
    installments:terms.installments??[],retainerPeriods:terms.retainerPeriods??[],retainerRounding:terms.retainerRounding??null,
    retainerCapacityPolicy:terms.retainerCapacityPolicy??null,retainerOveragePolicy:terms.retainerOveragePolicy??null,
    servicePeriodCharges:terms.servicePeriodCharges??[],serviceDimensions:terms.serviceDimensions??[]};
}

async function evidence(c,r,command) {
  const {before,terms}=await prepareContractRevision(c,r,r.params.id,command);
  const latest=before.versions[0], after=evidenceTerms(terms);
  const {rows:[result]}=await c.query('select valid_contract_term_review_payload($1::jsonb) valid',[after]);
  if (!result.valid) fail(422,'CONTRACT_TERM_REVIEW_INVALID','Check retained billing schedules, service terms, dates and the exact contract value.');
  return {before:{...evidenceTerms(latest),id:latest.id,version:latest.version},after};
}

async function publish(c,r,row,input,audit,status) {
  if (row.proposer_id!==r.user.sub || row.proposer_role!==r.user.activeRole)
    fail(403,'CONTRACT_TERM_REVIEW_DENIED','The current authorized proposer must publish the reviewed terms.');
  if (status==='Applied') return {publishedVersionId:row.published_version_id};
  const detail=await appendContractVersion(c,r,r.params.id,row.command,audit,row.id);
  return {publishedVersionId:detail.versions[0].id};
}

export async function getContractReviewDetail(c,r) {
  const detail=await getContract(c,r,r.params.id);
  const {rows:[schema]}=await c.query("select to_regclass('public.contract_term_review_notices') is not null ready");
  if (!schema.ready) return detail;
  const {rows:[policy]}=await c.query('select budget_approval_current_policy($1,$2,$4,$3) id',[...scope(r),kind]);
  return policy.id?{...detail,termReviewPolicyId:policy.id}:detail;
}

export function registerContractTermReviewRoutes(router,handle,audit) {
  registerStagedCommercialSourceReview(router,handle,audit,{
    kind,path:'/contracts/:id/term-reviews',configure:'commercial.contract_term_reviews.configure',
    decidePermission:'commercial.contract_term_reviews.decide',finalPermission:'commercial.contracts.manage',
    finalAction:'publish',appliedIdField:'publishedVersionId',finalSchema:z.object({}).strict(),label:'Contract Term Review',errorPrefix:'CONTRACT_TERM_REVIEW',
    eventIdentity:contractTermReviewEventIdentity,readSource,canPropose:()=>true,proposalSchema,
    proposalCommand:({revision})=>revision,reason:command=>command.reason,evidence,
    join:'left join commercial_contract_versions v on v.term_review_id=d.id',linkedColumns:'v.id published_version_id',finalize:publish,
    reviewFields:(r,row)=>({contractId:r.params.id,previousTerms:row.before_terms,publishedVersionId:row.published_version_id??null}),
  });
}
