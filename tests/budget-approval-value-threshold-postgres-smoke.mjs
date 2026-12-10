import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {runMigrations} from '../server/migration-runner.mjs';
import {expectedMigrationsFrom} from './support/expected-migrations.mjs';
import {withCommercialDatabase,withCommercialMigrationsThrough,migrateCommercialDatabase,withCommercialApi,
  commercialFixture as f} from './support/commercial-drafting-test.mjs';
import {seedCapacity} from './support/worker-capacity-test.mjs';
import {grantAmendmentPermissions,createAmendmentHierarchy,seedApplicableAmendmentVersion,amendmentWorkspace,
  amendmentApply,amendmentInput,amendmentPreview,addUtcDays} from './support/commercial-amendments-test.mjs';

const stageReference='Staged budget review';
const checked=({status,body},expected)=>{assert.equal(status,expected,JSON.stringify(body));return body;};
const thresholdMigration='155_wos06_budget_approval_value_thresholds';

await withCommercialDatabase(async({pool,databaseUrl})=>{
  await withCommercialMigrationsThrough(154,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  const {identities,today}=await seedCapacity(pool);
  await grantAmendmentPermissions(pool);
  const {manager,reader:owner,denied:reviewer}=identities;
  for(const [actor,keys] of [[manager,['commercial.budget_approvals.configure','notifications.view']],
    [owner,['notifications.view']],[reviewer,['commercial.contracts.view','notifications.view','approvals.view','commercial.budget_approvals.decide']]])
    await pool.query('insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[]) on conflict do nothing',[actor.id,keys]);
  await withCommercialApi({databaseUrl,identities,onServerError:s=>process.stderr.write(s)},async({request})=>{
    const post=(path,body,identity=manager)=>request(path,{method:'POST',body,identity});
    const effectiveOn=addUtcDays(today,4);
    const define=async code=>{
      const root=await createAmendmentHierarchy(request,code);
      const version=await seedApplicableAmendmentVersion(pool,manager,root.contract,today);
      const contract=await amendmentWorkspace(request,'Contract',root.contract.id);
      await amendmentApply(request,'Contract',root.contract.id,amendmentInput(contract,version,{effectiveOn}));
      return {root,version};
    };
    const {root,version}=await define('SYN-THRESHOLD-ENGAGEMENT');
    const projectRoot=await define('SYN-THRESHOLD-PROJECT');
    const parent=await amendmentWorkspace(request,'Engagement',projectRoot.root.engagement.id);
    await amendmentApply(request,'Engagement',projectRoot.root.engagement.id,amendmentInput(parent,projectRoot.version,{effectiveOn}));
    const path='/amendments/Engagement/'+root.engagement.id;
    const projectPath='/amendments/Project/'+projectRoot.root.project.id;
    const config={expectedPolicyId:null,effectiveFrom:today,enabled:true,ownerRole:owner.role,
      stages:[{userId:reviewer.id,role:reviewer.role}],reason:'Synthetic budget value policy'};
    // Preserve a real pre-threshold policy row without calling the current API against the historical schema.
    const previous=randomUUID();
    await pool.query(`insert into budget_approval_policies(id,organization_id,legal_entity_id,entity_type,entity_id,version,
      effective_from,enabled,owner_role,stages,actor_id,active_role,reason) values($1,$2,$3,'Engagement',$4,1,$5,true,$6,$7,$8,$9,$10)`,
    [previous,f.organizationId,f.legalEntityId,root.engagement.id,today,owner.role,JSON.stringify(config.stages),manager.id,manager.role,config.reason]);
    const old=await pool.query('select to_jsonb(p) policy from budget_approval_policies p where id=$1',[previous]);
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom(thresholdMigration));
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
    const {rows:[retained]}=await pool.query('select to_jsonb(p) policy from budget_approval_policies p where id=$1',[previous]);
    const {minimum_budget_value,minimum_budget_currency,stage_due_minutes,stage_notices,...original}=retained.policy;
    assert.deepEqual([minimum_budget_value,minimum_budget_currency,stage_due_minutes,stage_notices],[null,null,null,null]);
    assert.deepEqual(original,old.rows[0].policy);
    const workspace=await amendmentWorkspace(request,'Engagement',root.engagement.id);
    const input=(budget,more={})=>amendmentInput(workspace,version,{effectiveOn,budget,approvalReference:'SYN-DIRECT',...more});
    const preview=fields=>amendmentPreview(request,'Engagement',root.engagement.id,fields);
    const legacy=await preview(input('8999.0000'));
    assert.equal(legacy.budgetReview,undefined);
    checked(await post(path,{...input('8999.0000'),previewToken:legacy.previewToken}),409);
    const policyInput={...config,expectedPolicyId:previous,minimumBudgetValue:'9000.0123'};
    checked(await post(path+'/budget-policy',policyInput,owner),403);
    checked(await post(path+'/budget-policy',{...policyInput,minimumBudgetValue:'9000.01231'}),400);
    checked(await request(path+'/budget-approvals',{scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}}),403);
    const policy=checked(await post(path+'/budget-policy',policyInput),201).id;
    const settings=checked(await request(path+'/budget-approvals'),200);
    assert.equal(settings.minimumBudgetValue,'9000.0123');
    assert.equal(settings.latestMinimumBudgetValue,'9000.0123');
    assert.equal((await pool.query('select minimum_budget_currency from budget_approval_policies where id=$1',[policy])).rows[0].minimum_budget_currency,'GBP');
    const audit=(await pool.query(`select old_value,new_value,user_id,active_role from audit_logs
      where entity_id=$1 and action='Configure Budget Approval'`,[policy])).rows[0];
    assert.deepEqual(audit.old_value,{policyId:previous,version:1,effectiveFrom:today,enabled:true,stageCount:1,
      minimumBudgetValue:null,minimumBudgetCurrency:null});
    assert.deepEqual(audit.new_value,{budgetApprovalRecord:policy,policyId:policy,version:2,effectiveFrom:today,enabled:true,stageCount:1,
      minimumBudgetValue:'9000.0123',minimumBudgetCurrency:'GBP'});
    assert.equal(audit.user_id,manager.id);
    assert.equal(audit.active_role,manager.role);
    for(const [amount,required] of [['9000.0122',false],['9000.0123',true],['9000.0124',true]])
      assert.deepEqual((await preview(input(amount))).budgetReview,{policyId:policy,required});
    for(const mixed of [{budgetHours:'1.0000'},{expenseBudget:'0.0001'},{laborCostBudget:'0.0001'}])
      assert.deepEqual((await preview(input('9000.0122',mixed))).budgetReview,{policyId:policy,required:true});
    const low=input('9000.0122');
    const lowPreview=await preview(low);
    checked(await post(path+'/budget-drafts',{draftId:randomUUID(),expectedPolicyId:policy,amendment:{...low,previewToken:lowPreview.previewToken}}),422);
    const marker={...low,approvalReference:stageReference};
    checked(await post(path,{...marker,previewToken:(await preview(marker)).previewToken}),422);

    const revised=checked(await post(path+'/budget-policy',{...policyInput,expectedPolicyId:policy}),201).id;
    checked(await post(path,{...low,previewToken:lowPreview.previewToken}),409);
    const exact=input('9000.0123');
    const exactPreview=await preview(exact);
    assert.deepEqual(exactPreview.budgetReview,{policyId:revised,required:true});
    checked(await post(path,{...exact,previewToken:exactPreview.previewToken}),409);
    await assert.rejects(pool.query(`insert into commercial_amendments
      (id,organization_id,legal_entity_id,entity_type,entity_id,contract_id,contract_version_id,sequence,lifecycle_sequence,contract_version,
        effective_on,starts_on,ends_on,budget,before_value,after_value,reason,approval_reference,actor_id,active_role,correlation_id,operation_id)
      values($1,$2,$3,'Engagement',$4,$5,$6,1,$7,$8,$9,$10,$11,$12,$13,$14,'Synthetic direct guard','SYN-EXTERNAL',$15,$16,'synthetic-correlation','synthetic-operation')`,
    ['amendment-'+randomUUID(),f.organizationId,f.legalEntityId,root.engagement.id,root.contract.id,version.id,
      exact.expectedLifecycleSequence,exact.expectedContractVersion,exact.effectiveOn,exact.startsOn,exact.endsOn,exact.budget,
      {terms:exactPreview.before},{terms:{...exactPreview.after,budget:'9000.0122'}},manager.id,manager.role]),{code:'BAP02'});
    const saved=checked(await post(path+'/budget-drafts',{draftId:randomUUID(),expectedPolicyId:revised,amendment:{...exact,previewToken:exactPreview.previewToken}}),201);
    const ownerInbox=checked(await request('/api/v1/work-approvals/inbox',{identity:owner}),200);
    assert(ownerInbox.notifications.some(n=>n.draftId===saved.id&&n.eventKey==='commercial.approval_required'));
    const draftPath=path+'/budget-drafts/'+saved.id;
    assert.equal(checked(await post(draftPath+'/submit',{requestId:randomUUID()}),201).status,'Pending');
    const decision={requestId:randomUUID(),expectedStage:0,outcome:'Approved',reason:'Synthetic independent threshold approval'};
    checked(await post(draftPath+'/decide',decision),403);
    assert.equal(checked(await post(draftPath+'/decide',decision,reviewer),201).status,'Approved');
    const adopted=checked(await post(draftPath+'/adopt',{}),201).id;
    const adoptedRecord=(await pool.query('select budget::text, approval_reference from commercial_amendments where id=$1',[adopted])).rows[0];
    assert.equal(adoptedRecord.budget,'9000.0123');
    assert.equal(adoptedRecord.approval_reference,saved.id);

    const project=await amendmentWorkspace(request,'Project',projectRoot.root.project.id);
    const projectInput=budget=>amendmentInput(project,projectRoot.version,{effectiveOn,budget,approvalReference:'SYN-PROJECT-DIRECT'});
    const zero=checked(await post(projectPath+'/budget-policy',{...config,minimumBudgetValue:'0'}),201).id;
    assert.deepEqual((await amendmentPreview(request,'Project',project.entityId,projectInput('0'))).budgetReview,{policyId:zero,required:true});
    const projectPolicy=checked(await post(projectPath+'/budget-policy',{...config,expectedPolicyId:zero,minimumBudgetValue:'4000.0000'}),201).id;
    const under=projectInput('3999.9999');
    const projectPreview=await amendmentPreview(request,'Project',project.entityId,under);
    assert.deepEqual(projectPreview.budgetReview,{policyId:projectPolicy,required:false});
    const direct=checked(await post(projectPath,{...under,previewToken:projectPreview.previewToken}),201);
    assert.equal(direct.budget,'3999.9999');
    assert.equal(direct.approvalReference,under.approvalReference);
    assert.equal((await pool.query('select budget_approval_id from commercial_amendments where id=$1',[direct.id])).rows[0].budget_approval_id,null);
  });
});
console.log('Budget threshold PostgreSQL passed populated upgrade and replay, native decimal values below, equal and above, mixed changes, stale previews, scoped notices, and guarded adoption.');
