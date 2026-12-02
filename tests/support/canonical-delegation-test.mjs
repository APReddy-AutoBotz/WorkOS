import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {commercialFixture as f} from './commercial-drafting-test.mjs';
import {seedWorkApproval,prepareStagedWork,adoptStagedPolicy,submitStagedWork,readApprovalOwner,stagedDefinition} from './work-approval-test.mjs';
import {adoptActualInputs} from './actual-work-test.mjs';
import {createApprovalAssignment,adoptAssignmentApproval,assignmentApprovalDefinition,getAssignmentApprovalSource,proposeAssignment,ASSIGNMENT_APPROVAL_BASE as ab} from './assignment-approval-test.mjs';
import {adoptLeavePolicy,createLeave,leaveCapacity} from './leave-approval-test.mjs';
export const delegationBase='/api/v1/work-approvals/delegations';
export const delegationOk=(r,status=200)=>{assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
export const waitForDelegationStart=async d=>{const ms=Date.parse(d.startsAt)-Date.now()+50;if(ms>0)await delay(ms);};
export const seedDelegationFixture=async pool=>{
 const fx=await seedWorkApproval(pool),ids=fx.identities,id=randomUUID(),username='synthetic-canonical-delegate';await pool.query("insert into users(id,username,email,status)values($1,$2,$3,'Active')",[id,username,username+'@example.test']);await pool.query("insert into user_roles(user_id,role_id)select $1,id from roles where name='Admin'",[id]);await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active)values($1,$2,$3,true)',[id,f.organizationId,f.legalEntityId]);ids.delegate={id,username,role:'Admin'};
 await pool.query("insert into role_permissions(role_name,permission_key,enabled)values('Employee','leave.self_service',true)on conflict(role_name,permission_key)do update set enabled=true");return fx;
};
export const delegationDefinition=(fx,extra={})=>({delegateUserId:fx.identities.delegate.id,role:'Admin',workerIds:stagedDefinition(fx.identities).workerIds,sourceKinds:['Creation','Leave','Material','Work'],clockBasis:'UTC',cohort:'NewInstances',startsAt:new Date(Date.now()+3000).toISOString(),endsAt:new Date(Date.now()+600000).toISOString(),...extra});
export const adoptDelegation=async(request,identity,definition,requestId=randomUUID())=>request(delegationBase,{method:'POST',identity,body:{expectedOwnerKey:await readApprovalOwner(request,identity),definition,requestId,reason:'Synthetic explicit prospective substitute authority'}});
export const revokeDelegation=async(request,identity,id,requestId=randomUUID())=>request(delegationBase+'/'+id+'/revoke',{method:'POST',identity,body:{expectedOwnerKey:await readApprovalOwner(request,identity),requestId,reason:'Synthetic revoke future delegated decisions'}});
export const delegationInstancePath=(kind,id)=>'/api/v1/work-approvals'+(kind==='Work'?'':kind==='Leave'?'/leave':'/assignments')+'/instances/'+id;
export const readDelegationInstance=async(request,kind,id,identity)=>delegationOk(await request(delegationInstancePath(kind,id),{identity})).instance;
export const delegationCommand=async(request,identity,i,decision='Approved',requestId=randomUUID(),reason='Synthetic inspected delegated current stage')=>({expectedOwnerKey:await readApprovalOwner(request,identity),expectedSourceToken:i.sourceToken,expectedSequence:i.state.sequence,decision,requestId,reason});
export const decideDelegationInstance=async(request,identity,kind,i,decision='Approved',requestId=randomUUID(),reason='Synthetic inspected delegated current stage')=>request(delegationInstancePath(kind,i.id)+'/decisions',{method:'POST',identity,body:await delegationCommand(request,identity,i,decision,requestId,reason)});
export const prepareDelegationInputs=async(request,fx)=>{
 const ids=fx.identities;await prepareStagedWork(request,ids,fx.today);await adoptActualInputs(request,fx.today);await adoptStagedPolicy(request,ids,fx.today,{...stagedDefinition(ids),stageDueMinutes:90,reminderLeadMinutes:15,escalationUserId:ids.requester.id});const assignment=await createApprovalAssignment(request,fx);const assignmentPolicy=await adoptAssignmentApproval(request,fx,{...assignmentApprovalDefinition(ids),creationRequired:true});await adoptLeavePolicy(request,fx);
 return{assignment,assignmentPolicy};
};
export const createAssignmentDelegationSources=async(request,fx,inputs)=>{
 const ids=fx.identities;
 const material=delegationOk(await proposeAssignment(request,fx,(await getAssignmentApprovalSource(request,inputs.assignment.id)).body.source),201).instance;
 const creation=delegationOk(await request(ab+'/creations',{method:'POST',identity:ids.requester,body:{expectedOwnerKey:await readApprovalOwner(request,ids.requester),expectedPolicyId:inputs.assignmentPolicy.id,employeeId:f.ownerId,projectId:f.projectId,definition:{role:null,quantityUnit:'percentage',quantityExact:'20',startsOn:fx.today,endsOn:fx.today,billable:false,status:'Active',comment:'Synthetic delegated creation'},reason:'Synthetic delegated source request',requestId:randomUUID()}}),201).instance;
 return [['Material',material],['Creation',creation]];
};
export const createDelegationSources=async(request,fx,inputs)=>{
 const ids=fx.identities,work=(await submitStagedWork(request,ids.reader,fx.today,{entries:[{work_type:'Project Work',project_id:f.projectId,category_code:'BILL',work_date:fx.today,hours:'4',billable:true,remark:'Synthetic delegated four retained hours',evidence_url:'https://example.test/work/delegated',work_reference:'SYN-DELEGATED'}]})).instance;
 const assignments=await createAssignmentDelegationSources(request,fx,inputs);
 const leave=(await createLeave(request,fx)).instance;return[['Work',work],...assignments,['Leave',leave]];
};
export const canonicalSnapshot=async(pool,tables)=>Object.fromEntries(await Promise.all(tables.map(async t=>[t,(await pool.query(`select to_jsonb(x)v from ${t} x order by to_jsonb(x)::text`)).rows])));
export const proveDelegationFlow=async({pool,request,fx,hooks={}})=>{
 const ids=fx.identities,inputs=await prepareDelegationInputs(request,fx),old=(await submitStagedWork(request,ids.legacyImport,fx.today)).instance,grants=await canonicalSnapshot(pool,['users','user_roles','role_permissions','user_permission_grants','user_organization_scopes','approval_delegations']);
 const definition=delegationDefinition(fx),adopted=hooks.adopt?await hooks.adopt(definition):delegationOk(await adoptDelegation(request,ids.manager,definition),201).delegation;await waitForDelegationStart(adopted.definition);
 assert.equal((await readDelegationInstance(request,'Work',old.id)).delegations,undefined);assert.equal((await pool.query('select count(*)::int n from canonical_delegation_bindings where instance_id=$1',[old.id])).rows[0].n,0);assert.deepEqual(await canonicalSnapshot(pool,Object.keys(grants)),grants);
 const sources=await createDelegationSources(request,fx,inputs);for(const [kind,i]of sources){assert.equal(i.delegations.length,1);assert.equal(i.delegations[0].delegateUserId,ids.delegate.id);assert.equal(i.delegations[0].delegatorUserId,ids.manager.id);assert(i.delegations[0].eligible,kind);}
 const workInstanceId=sources.find(([kind])=>kind==='Work')[1].id;
 const firstStageClock=async()=>(await pool.query(
  'select policy_id,approver_id,escalation_id,due_at from work_approval_timed_stages where instance_id=$1 and stage=0',
  [workInstanceId])).rows;
 const initialClock=await firstStageClock();
 assert.equal(initialClock.length,1);
 assert.equal(initialClock[0].approver_id,ids.manager.id);
 assert.equal(initialClock[0].escalation_id,ids.requester.id);
 const reminderRecipients=async()=>(await pool.query(
  'select r.user_id from work_approval_reminder_candidates c join work_approval_recipients r on r.id=c.recipient_id where c.instance_id=$1 and c.stage=0 order by r.user_id',
  [workInstanceId])).rows.map(r=>r.user_id);
 assert.deepEqual(await reminderRecipients(),[ids.manager.id,ids.delegate.id].sort());
 if(hooks.inspectInbox)await hooks.inspectInbox(sources);
 if(hooks.decideBatch)await hooks.decideBatch(ids.delegate,sources);else for(const [kind,i]of sources)delegationOk(await decideDelegationInstance(request,ids.delegate,kind,i),201);
 for(const [kind,i]of sources){const current=await readDelegationInstance(request,kind,i.id),t=current.transitions[0];assert.equal(current.state.status,'Pending');assert.equal(t.actorId,ids.delegate.id);assert.equal(t.delegationBindingId,i.delegations[0].id);assert.notEqual(t.actorId,ids.manager.id);const command=await delegationCommand(request,ids.delegate,i,t.decision,t.requestId,t.reason),replays=await Promise.all([0,1].map(()=>request(delegationInstancePath(kind,i.id)+'/decisions',{method:'POST',identity:ids.delegate,body:command})));assert.deepEqual(replays.map(r=>r.status),[200,200]);assert.deepEqual(replays[0].body.receipt,t);assert.deepEqual(replays[1].body.receipt,t);}
 assert.equal(await leaveCapacity(request,fx.today,ids.reader),'8');assert.equal((await pool.query('select status from timesheets where id=$1',[sources[0][1].timesheetId])).rows[0].status,'Submitted');assert.equal(String((await pool.query('select percentage from project_allocations where id=$1',[inputs.assignment.id])).rows[0].percentage),'20');assert.equal((await pool.query('select count(*)::int n from project_allocations where id=$1',[sources[2][1].assignmentId])).rows[0].n,0);
 const finalSources=[];for(const[k,i]of sources.slice(0,3))finalSources.push([k,await readDelegationInstance(request,k,i.id)]);
 if(hooks.decideBatch)await hooks.decideBatch(ids.second,finalSources);else for(const[k,i]of finalSources)delegationOk(await decideDelegationInstance(request,ids.second,k,i),201);
 const path='/api/v1/actual-work/workers/'+f.ownerId,query='?startsOn='+fx.today+'&endsOn='+fx.today,report=delegationOk(await request(path+'/period'+query));assert.equal(report.result.includedHoursExact,'4');assert.equal(report.result.eligibleAvailableHoursExact,'8');assert.equal(report.result.percentage.displayPercent,'50');
 const exportBody=hooks.retain?await hooks.retain(report):delegationOk(await request(path+'/evidence',{method:'POST',body:{startsOn:fx.today,endsOn:fx.today,expectedSourceToken:report.result.sourceToken,requestId:randomUUID(),reason:'Synthetic pre-leave delegated immutable CSV'}}),201);assert.equal(createHash('sha256').update(exportBody.csv).digest('hex'),exportBody.evidence.artifact.sha256);
 const frozen=await canonicalSnapshot(pool,['work_submission_evidence','work_submission_decisions','work_approval_transitions','actual_work_evidence','timesheet_entries','assignment_versions']);
 const [leaveKind,leave]=sources[3],finalLeave=await readDelegationInstance(request,leaveKind,leave.id);if(hooks.decideBatch)await hooks.decideBatch(ids.second,[[leaveKind,finalLeave]]);else delegationOk(await decideDelegationInstance(request,ids.second,leaveKind,finalLeave),201);
 assert.equal(await leaveCapacity(request,fx.today,ids.reader),'0');const zero=delegationOk(await request(path+'/period'+query));assert.equal(zero.result.status,'not_applicable');assert.equal(zero.result.includedHoursExact,'4');if(hooks.cancelLeave)await hooks.cancelLeave(leave);else delegationOk(await request('/api/leave/requests/'+leave.requestId+'/cancel',{method:'PATCH',identity:ids.reader}));assert.equal(await leaveCapacity(request,fx.today,ids.reader),'8');
 const csv=hooks.artifact?await hooks.artifact(exportBody):delegationOk(await request(path+'/evidence/'+exportBody.evidence.id+'/artifact'+query));assert.equal(csv.csv,exportBody.csv);assert.deepEqual(await canonicalSnapshot(pool,Object.keys(frozen)),frozen);assert.deepEqual(await firstStageClock(),initialClock);
 const revoke=hooks.revoke?await hooks.revoke(adopted):delegationOk(await revokeDelegation(request,ids.manager,adopted.id),201).delegation;assert(revoke.revokedAt);for(const[k,i]of sources){const current=await readDelegationInstance(request,k,i.id);assert(current.delegations[0].revokedAt);assert.equal(current.delegations[0].eligible,false);assert.equal(current.transitions[0].actorId,ids.delegate.id);assert.equal(current.transitions.length,2);}
 assert.deepEqual(await canonicalSnapshot(pool,Object.keys(grants)),grants);console.log('Canonical delegation connected four-domain proof:',JSON.stringify({today:fx.today,delegation:adopted.id,work:sources[0][1].id,material:sources[1][1].id,creation:sources[2][1].id,leave:sources[3][1].id,actualActor:ids.delegate.id,delegator:ids.manager.id,oldInstanceUnbound:true,noPermissionOrRoleMutation:true,exactReplay:true,intermediateCapacity:'8',finalLeaveCapacity:'0',cancelledCapacity:'8',approvedHours:'4',originalClocksRetained:true,oldCsvSha:exportBody.evidence.artifact.sha256,historyRetainedAfterRevocation:true}));return{inputs,adopted,sources};
};
