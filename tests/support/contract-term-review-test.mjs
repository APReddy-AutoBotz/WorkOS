import {seedCapacity} from './worker-capacity-test.mjs';
import {addUtcDays,amendmentContractInput,amendmentPermissions,amendmentPost,amendmentTransition,grantAmendmentPermissions} from './commercial-amendments-test.mjs';

export const termReviewPermissions={
  manager:[...amendmentPermissions,'commercial.contract_term_reviews.configure','notifications.view'],
  reader:['commercial.contracts.view','notifications.view'],
  denied:['commercial.contracts.view','commercial.contract_term_reviews.decide','approvals.view','notifications.view'],
};

export async function seedContractTermReview(pool) {
  const fixture=await seedCapacity(pool);
  await grantAmendmentPermissions(pool);
  await grantContractTermReviewPermissions(pool,fixture.identities);
  return fixture;
}

export async function grantContractTermReviewPermissions(pool,identities) {
  for (const [name,keys] of Object.entries(termReviewPermissions)) {
    await pool.query(`insert into user_permission_grants(user_id,permission_key)
      select $1,key from unnest($2::text[]) key join permission_definitions p on p.permission_key=key on conflict do nothing`,
    [identities[name].id,keys]);
  }
}

export async function setupTermReviewContract(request,code,today) {
  const input=amendmentContractInput(code);
  const contract=await amendmentPost(request,'/contracts',input);
  await amendmentTransition(request,'Contract',contract.id,0,contract.versions[0].id);
  const {number,clientId,...terms}=input;
  const revision={...terms,expectedVersion:1,effectiveFrom:addUtcDays(today,4),value:'31500.1201',
    billingTerms:'Synthetic revised payment terms',reason:'Synthetic exact revision proposal'};
  return {contract,revision};
}
