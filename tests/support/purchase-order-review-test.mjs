import {seedCapacity} from './worker-capacity-test.mjs';
import {amendmentContractInput,amendmentPermissions,amendmentPost,amendmentTransition,grantAmendmentPermissions} from './commercial-amendments-test.mjs';

export const poReviewPermissions={
  manager:[...amendmentPermissions,'commercial.purchase_order_reviews.configure','notifications.view'],
  reader:['commercial.contracts.view','notifications.view'],
  denied:['commercial.contracts.view','commercial.contracts.manage','commercial.purchase_orders.release','approvals.view','notifications.view'],
};

export async function seedPurchaseOrderReview(pool) {
  const fixture=await seedCapacity(pool);
  await grantAmendmentPermissions(pool);
  for (const [name,keys] of Object.entries(poReviewPermissions)) {
    await pool.query(`insert into user_permission_grants(user_id,permission_key)
      select $1,key from unnest($2::text[]) key join permission_definitions p on p.permission_key=key on conflict do nothing`,
    [fixture.identities[name].id,keys]);
  }
  return fixture;
}

export async function setupReviewOrders(request,code) {
  const contract=await amendmentPost(request,'/contracts',amendmentContractInput(`${code}-CONTRACT`));
  const pin=contract.versions[0].id;
  await amendmentTransition(request,'Contract',contract.id,0,pin);
  const create=label=>amendmentPost(request,'/purchase-orders',{contractId:contract.id,contractVersionId:pin,
    number:`${code}-${label}`,value:'7500.4500',currency:'GBP',startsOn:'2020-01-01',endsOn:'2098-12-31',
    warningThresholdPercent:'75.00',reason:'Synthetic purchase order release setup'});
  return {contract,pin,create};
}
