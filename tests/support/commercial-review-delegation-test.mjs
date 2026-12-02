import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {commercialFixture as scope} from './commercial-drafting-test.mjs';

const route='/api/v1/work-approvals/delegations';

export async function seedCommercialReviewDelegate(pool,role,permissions) {
  const account={id:randomUUID(),username:'synthetic-review-delegate',role,employeeRecordId:'employee-synthetic-review-delegate'};
  await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
    values($1,'SYN-COMMERCIAL-REVIEW-DELEGATE','Synthetic review delegate','review-worker@example.test','Reviewer','Delivery','US','director-commercial','Active',$2,$3)`,
  [account.employeeRecordId,scope.organizationId,scope.legalEntityId]);
  await pool.query("insert into users(id,username,email,status,employee_record_id) values($1,$2,'review-account@example.test','Active',$3)",
    [account.id,account.username,account.employeeRecordId]);
  await pool.query('insert into user_roles(user_id,role_id) select $1,id from roles where name=$2',[account.id,role]);
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',
    [account.id,scope.organizationId,scope.legalEntityId]);
  await pool.query('insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[]) on conflict do nothing',
    [account.id,permissions]);
  return account;
}

export async function grantCommercialReviewDelegation(request,actor,delegate,policyIds) {
  const list=await request(route,{identity:actor});
  assert.equal(list.status,200,JSON.stringify(list.body));
  const start=Date.now()+2500;
  const definition={delegateUserId:delegate.id,role:actor.role,sourceKinds:['CommercialReview'],
    commercialReviewPolicyIds:[...policyIds].sort(),clockBasis:'UTC',cohort:'NewInstances',
    startsAt:new Date(start).toISOString(),endsAt:new Date(start+300000).toISOString()};
  const send=(patch={})=>request(route,{identity:actor,method:'POST',body:{
    expectedOwnerKey:list.body.ownerKey,requestId:randomUUID(),reason:'Synthetic exact commercial review delegation',
    definition:{...definition,...patch},
  }});
  const outside=await send({commercialReviewPolicyIds:[randomUUID()]});
  assert.equal(outside.status,422,JSON.stringify(outside.body));
  const grant=await send();
  assert.equal(grant.status,201,JSON.stringify(grant.body));
  const duplicate=await send({startsAt:new Date(Date.now()+2500).toISOString()});
  assert.equal(duplicate.status,409,JSON.stringify(duplicate.body));
  await delay(Math.max(0,start-Date.now()+30));
  return {delegation:grant.body.delegation,revoke:()=>request(route+'/'+grant.body.delegation.id+'/revoke',{
    identity:actor,method:'POST',body:{expectedOwnerKey:list.body.ownerKey,requestId:randomUUID(),reason:'Synthetic prospective revocation'},
  })};
}
