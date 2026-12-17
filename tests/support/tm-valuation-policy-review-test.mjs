import {randomUUID} from 'node:crypto';
import {tmValuationReadPermissions} from '../../server/modules/commercial-tm/approved-work.mjs';
import {seedCapacity} from './worker-capacity-test.mjs';
import {amendmentContractInput,amendmentEngagementInput,amendmentPost,grantAmendmentPermissions} from './commercial-amendments-test.mjs';

export const valuationBase='/api/v1/governed-tm-valuations';
export const configureTmReview='commercial.tm_policy_reviews.configure';
export const decideTmReview='commercial.tm_policy_reviews.decide';
const write=[...tmValuationReadPermissions,'notifications.view','commercial.contracts.manage','commercial.tm_valuation.create'];
export const tmPolicyReviewPermissions={
  manager:[...write,configureTmReview],reader:['commercial.contracts.view','notifications.view'],
  denied:[...write,'approvals.view',decideTmReview],
};
export const tmReviewTestAccount=identity=>({userId:identity.id,role:identity.role});

export async function grantTmPolicyReviewPermissions(pool,identities) {
  for (const [name,permissions] of Object.entries(tmPolicyReviewPermissions)) {
    await pool.query(`insert into user_permission_grants(user_id,permission_key)
      select $1,key from unnest($2::text[]) key join permission_definitions p on p.permission_key=key on conflict do nothing`,
    [identities[name].id,permissions]);
  }
}

export async function seedTmPolicyReview(pool) {
  const fixture=await seedCapacity(pool);
  await grantAmendmentPermissions(pool);
  await grantTmPolicyReviewPermissions(pool,fixture.identities);
  return fixture;
}

export async function createTmReviewEngagement(request,today,code) {
  const contract=await amendmentPost(request,'/contracts',amendmentContractInput(code+'-C',{model:'time_and_materials'}));
  const engagement=await amendmentPost(request,'/engagements',amendmentEngagementInput(code+'-E',contract));
  const policies=valuationBase+'/policies';
  const query=await request(policies+'?engagementId='+engagement.id);
  if (query.status!==200) throw new Error('Scoped valuation context unavailable in synthetic fixture');
  const first={expectedOwnerKey:query.body.ownerKey,requestId:randomUUID(),engagementId:engagement.id,expectedLatestId:null,effectiveFrom:today,
    definition:{version:'governed-tm/1',currency:'GBP',precision:2,rounding:'HALF_UP',aggregation:'PER_ENTRY',
      capTreatment:'NONE',exclusions:'NONE',unit:'HOUR',approvalTreatment:'NONE'},reason:'Synthetic initial valuation policy'};
  const initial=(await amendmentPost(request,policies,first)).policy;
  return {engagement,first,initial};
}
