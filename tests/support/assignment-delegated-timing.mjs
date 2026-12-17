import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {collectAssignmentLeaveBreaches,dispatchAssignmentLeaveOverdue} from '../../server/modules/approvals/assignment-leave-escalation.mjs';
import {collectAssignmentLeaveReminders} from '../../server/modules/approvals/overdue-work.mjs';
import {assertApprovalStageIntent,seedRequiredApprovalStageChannels} from './approval-stage-channels-test.mjs';
import {adoptAssignmentApproval,assignmentApprovalDefinition,createApprovalAssignment} from './assignment-approval-test.mjs';
import {adoptDelegation,createAssignmentDelegationSources,delegationDefinition,delegationOk,seedDelegationFixture,waitForDelegationStart} from './canonical-delegation-test.mjs';
import {migrateCommercialDatabase,withCommercialApi,withCommercialDatabase} from './commercial-drafting-test.mjs';
import {seedCommercialReviewDelegate} from './commercial-review-delegation-test.mjs';
import {WORK_APPROVAL_BASE} from './work-approval-test.mjs';

const inboxPath=WORK_APPROVAL_BASE+'/inbox';
const overdueKey='approval.overdue_or_escalated';

export async function verifyEligibleAssignmentDelegateTiming() {
  await withCommercialDatabase(async ({pool,databaseUrl})=>{
    await migrateCommercialDatabase(pool);
    const fixture=await seedDelegationFixture(pool);
    const ids=fixture.identities;
    const eligible=await seedCommercialReviewDelegate(pool,ids.delegate.role,[]);
    await seedRequiredApprovalStageChannels(pool,ids.manager.id);

    const eventIds=[];
    await withCommercialApi({databaseUrl,identities:ids},async ({request})=>{
      const assignment=await createApprovalAssignment(request,fixture);
      const assignmentPolicy=await adoptAssignmentApproval(request,fixture,{
        ...assignmentApprovalDefinition(ids),creationRequired:true,stageDueMinutes:2,reminderLeadMinutes:1,escalationUserId:eligible.id,
      });
      const definition=delegationDefinition(fixture,{sourceKinds:['Creation','Material'],delegateUserId:eligible.id});
      const {delegation}=delegationOk(await adoptDelegation(request,ids.manager,definition),201);
      await waitForDelegationStart(delegation.definition);
      const instances=await createAssignmentDelegationSources(request,fixture,{assignment,assignmentPolicy});
      for (const [kind,instance] of instances) {
        const [binding]=instance.delegations;
        assert.equal(binding.delegationId,delegation.id,kind);
        assert.equal(binding.delegateUserId,eligible.id,kind);
        assert.equal(binding.eligible,true,kind);
      }
      const due=Math.max(...instances.map(([,instance])=>Date.parse(instance.stageDeadline.dueAt)));
      const inbox=async identity=>delegationOk(await request(inboxPath,{identity}));
      const remind=()=>collectAssignmentLeaveReminders(pool);
      await remind();
      assert(!(await inbox(eligible)).notifications.some(receipt=>receipt.reminder));
      await delay(Math.max(0,due-60000-Date.now()+50));
      await Promise.all([remind(),remind()]);
      const reminderInbox=await inbox(eligible);
      const reminders=reminderInbox.notifications.filter(receipt=>receipt.reminder);
      assert.equal(reminders.length,2);
      for (const [kind,instance] of instances) {
        const reminder=reminders.find(receipt=>receipt.instanceId===instance.id);
        const action=reminderInbox.notifications.find(receipt=>receipt.instanceId===instance.id&&!receipt.reminder);
        assert(reminder&&action,kind);
        assert.deepEqual(reminder.reasons,['current_stage_approver']);
        assert.equal(reminder.eventId,action.eventId);
        assert.equal(reminder.operationId,action.operationId);
        assert.notEqual(reminder.id,action.id);
        const acknowledged=delegationOk(await request(`${inboxPath}/${reminder.id}/read`,{method:'POST',identity:eligible,
          body:{expectedOwnerKey:reminderInbox.ownerKey}}));
        assert(acknowledged.notification.readAt);
      }
      assert((await inbox(eligible)).notifications.filter(receipt=>!receipt.reminder).every(receipt=>receipt.readAt===null));

      await delay(Math.max(0,due-Date.now()+50));
      const collect=()=>collectAssignmentLeaveBreaches(pool);
      const dispatch=()=>dispatchAssignmentLeaveOverdue(pool);
      await Promise.all([collect(),collect()]);
      await Promise.all([dispatch(),dispatch()]);
      const [delegatedInbox,namedInbox]=await Promise.all([inbox(eligible),inbox(ids.manager)]);
      const delegated=delegatedInbox.notifications.filter(receipt=>receipt.eventKey===overdueKey);
      const named=namedInbox.notifications.filter(receipt=>receipt.eventKey===overdueKey);
      assert.equal(delegated.length,2);
      assert.equal(named.length,2);
      for (const [kind,instance] of instances) {
        const receipt=delegated.find(row=>row.instanceId===instance.id);
        const original=named.find(row=>row.instanceId===instance.id);
        assert(receipt&&original,kind);
        assert.deepEqual(receipt.reasons,['current_stage_approver','escalation_target']);
        assert.deepEqual(original.reasons,['current_stage_approver']);
        assert.equal(receipt.eventId,original.eventId);
        assert.equal(receipt.operationId,original.operationId);
        assert.equal(receipt.policyClass,'CONTROL_MANDATORY');
        assert.notEqual(receipt.id,original.id);
        await assertApprovalStageIntent(pool,receipt,eligible.id,'Assignment');
        eventIds.push(receipt.eventId);
        const unauthorized=await request(`${inboxPath}/${receipt.id}/read`,{method:'POST',identity:ids.manager,
          body:{expectedOwnerKey:namedInbox.ownerKey}});
        assert.equal(unauthorized.status,404);
      }
    });

    await withCommercialApi({databaseUrl,identities:ids,runBackgroundWorkers:true},async ({request})=>{
      delegationOk(await request('/api/organization-setup/module-releases/notifications',{method:'PUT',
        body:{enabled:true,expectedRevision:0,evidence:'Synthetic assignment deadline transport rehearsal'}}),201);
      const timeout=Date.now()+68000;
      let attempts;
      do {
        ({rows:attempts}=await pool.query(`select d.event_id,d.status,d.channel_decision,d.recipient_reasons,a.attempt,a.provider,a.outcome
          from approval_stage_channel_deliveries d left join approval_stage_channel_attempts a on a.delivery_id=d.id
          where d.account_id=$1 and d.source_kind='Assignment' and d.channel='Email' and d.event_id=any($2::text[])
          order by d.event_id,a.attempt`,[eligible.id,eventIds]));
        if (attempts.length===eventIds.length&&attempts.every(row=>row.status==='Accepted')) break;
        await delay(300);
      } while (Date.now()<timeout);
      assert.deepEqual(attempts,[...eventIds].sort().map(eventId=>({event_id:eventId,status:'Accepted',channel_decision:'Required',
        recipient_reasons:['current_stage_approver','escalation_target'],attempt:1,provider:'mock',outcome:'Accepted'})));
    });
    console.log('Eligible assignment delegate received both source reminders, both overdue receipts and two single-attempt mock Emails.');
  });
}
