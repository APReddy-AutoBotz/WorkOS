import {sendLeaveDecisionError} from '../leave/decision-independence.mjs';
import {workApprovalInboxRows} from './work-approval-inbox.mjs';
import {registerCanonicalDelegationRoutes} from './canonical-delegation-router.mjs';
import {registerLeaveApprovalRoutes} from './leave-approval-router.mjs';
import {leaveApprovalInboxRows,setLeaveApprovalContext} from './leave-approval-service.mjs';
import {timedWorkInboxRows} from './overdue-work.mjs';
import { workApprovalRecipientScope } from './work-approval-service.mjs';
import { readApprovedWorkCorrectionEvidence } from './approved-work-correction-evidence.mjs';
import { canInspectApprovedWorkCorrection } from '../../../shared/work-approval.mjs';
import {retainerRiskInboxRows} from '../commercial-drafting/retainer-risk-inbox.mjs';
import {purchaseOrderRiskInboxRows} from '../commercial-drafting/purchase-order-risk-inbox.mjs';
import {fixedFeeRiskInboxRows} from '../commercial-drafting/fixed-fee-risk-inbox.mjs';
import { registerReversalDecisions } from '../invoice-export/reversal-decisions.mjs';
import { reversalDecisionInboxRows } from '../invoice-export/reversal-decision-inbox.mjs';
import { reversalReviewInboxRows } from '../invoice-export/reversal-review-inbox.mjs';
import {milestoneBillingInboxRows,setMilestoneBillingInboxContext} from '../milestone-billing/inbox.mjs';
import {budgetApprovalInboxRows} from '../commercial-drafting/budget-approval-inbox.mjs';
import {commercialApprovalPromptInboxRows} from '../commercial-rates/pre-submission-prompts.mjs';
import {integrationAlertInboxRows} from '../integrations/integration-alert-inbox.mjs';
import {invoiceActionInboxRows,setInvoiceActionReadContext} from '../invoice-action/inbox.mjs';
import {invoiceExportInboxRows,setInvoiceExportNoticeReadContext} from '../invoice-export/notice-inbox.mjs';
import {invoiceBatchInboxRows,setInvoiceBatchInboxContext} from '../invoice-approval/inbox.mjs';
import {tmBillingInboxRows,setTmBillingInboxContext} from '../tm-billing/inbox.mjs';
import {commercialApprovalInboxRows,setCommercialApprovalContext} from '../commercial-rates/approval-inbox.mjs';
import {registerAssignmentApprovalRoutes} from './assignment-approval-router.mjs';
import {assignmentApprovalInboxRows,setAssignmentApprovalContext} from './assignment-approval-service.mjs';
import { registerPeriodNoticeRoutes } from '../notifications/work-period-notice-router.mjs';
import { periodNoticeInboxRows } from '../notifications/work-period-notice-service.mjs';
import {assignmentEffectiveInboxRows} from '../notifications/assignment-effective-inbox.mjs';
import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import {inspectWorkReassignment,reassignPendingWork} from './work-approval-reassignment.mjs';
import {adoptWorkReopenPolicy,inspectWorkReopen,readWorkReopenPolicy,readWorkReopenReceipt,reopenApprovedWork} from './work-approval-reopen.mjs';
import { z } from 'zod';
import { WORK_APPROVAL_VERSION, validWorkApprovalPolicy, approvalUuid, approvalHash } from '../../../shared/work-approval.mjs';
import { validCapabilityDate } from '../../../shared/workforce-capabilities.mjs';
import { lockWorkPolicy } from '../work-capture/assignment-work-policy.mjs';
import { workApprovalEnvelope, workApprovalOwner, workApprovalFail, workApprovalScope, setWorkApprovalContext, workApprovalActor, scopedWorkApproval, workApprovalView, decideWorkApproval, withdrawWorkApproval } from './work-approval-service.mjs';
const uuid = z.string().uuid().refine(approvalUuid), hash = z.string().refine(approvalHash), date = z.string().refine(validCapabilityDate), reason = z.string().trim().min(1).max(1000);
const configPermissions = ['settings.manage', 'permissions.manage', 'notifications.manage', 'approvals.view'];
export const createWorkApprovalRouter = options => {
    const { pool, requireDatabase, requireAuth, requirePermission, buildEmployeeScopeWhere, audit } = options, router = Router();
    router.use(requireDatabase, requireAuth, requirePermission('employees.view'));
    const parse = (schema, v) => {
        const p = schema.safeParse(v);
        if (!p.success)
            workApprovalFail('WORK_APPROVAL_INVALID', 'Choose explicit valid policy, source, current-stage, account and request fields.', 400);
        return p.data;
    };
    const config = configPermissions.map(requirePermission), read = (req, res, next) => req.user.permissions.includes('timesheets.submit') ? next() : res.status(403).json({ error: 'Work approval access is unavailable.' });
    const handle = (write, fn, { sourceLock = false, currentSnapshot = false } = {}) => async (req, res) => {
        let c, begun = false, sessionLock = null, lifecycleLock = null, discard = false;
        try {
            if (write && req.body?.expectedOwnerKey !== workApprovalOwner(req))
                workApprovalFail('WORK_APPROVAL_OWNER_CHANGED', 'Account, active role or scope changed. Reload explicitly.');
            c = await pool.connect();
            if (write) {
                sessionLock = 'work-approval-scope:' + workApprovalScope(req).join(':');
                await c.query('select pg_advisory_lock(hashtextextended($1,0))', [sessionLock]);
            }
            if (write && sourceLock) {
                lifecycleLock = 'commercial-lifecycle:' + workApprovalScope(req).join(':');
                await c.query('select pg_advisory_lock(hashtextextended($1,0))', [lifecycleLock]);
            }
            await c.query(currentSnapshot ? 'begin isolation level read committed' : 'begin isolation level repeatable read');
            begun = true;
            const out = await fn(c, req);
            await c.query('commit');
            begun = false;
            res.status(out.status ?? 200).json({ ...workApprovalEnvelope(req), ...(out.body ?? out) });
        }
        catch (e) {
            if (begun)
                await c.query('rollback').catch(() => { });
            if (e.status && sendLeaveDecisionError(res,e)) return;
            if (e.statusCode)
                res.status(e.statusCode).json({ error: e.message, code: e.code });
            else if (e.code==='BAP01')
                res.status(403).json({error:'A current scoped budget notification recipient is required.',code:'BUDGET_APPROVAL_DENIED'});
            else if (['ALP01', 'ALP02'].includes(e.code))
                res.status(422).json({ error: 'Current assignment overlap policy rejects or cannot validate this final source. Reload planning and policy.', code: e.code === 'ALP01' ? 'ASSIGNMENT_OVERLAP_BLOCKED' : 'ASSIGNMENT_OVERLAP_AUTHORITY' });
            else if (e.code==='WRA01')
                res.status(403).json({error:'Current scoped reviewer reassignment authority is required.',code:'WORK_REASSIGNMENT_FORBIDDEN'});
            else if (e.code==='WGR01')
                res.status(403).json({error:'Current scoped work correction authority is required.',code:'WORK_REOPEN_FORBIDDEN'});
            else if (['WRA02','WRA03','WGR02','WGR03','CDG02','CDG03','LGA02','LGA03','LGA04','IBA02','ASA01','ASA02','ASA03','ASA04','WDN02', 'WDN03', '23505', '40001', 'WGA02', 'WGA03', 'WGA04', 'WGA05'].includes(e.code))
                res.status(409).json({ error: 'Work approval authority, source or current stage changed. Read history before retrying.', code: 'WORK_APPROVAL_CONFLICT' });
            else if (['CDG01','LGA01','IBA01','CCA01','WDN01', '23514', '23503', 'WGA01'].includes(e.code))
                res.status(422).json({ error: 'The scoped work approval configuration/evidence is invalid.', code: 'WORK_APPROVAL_AUTHORITY' });
            else {
                console.error('Work approval operation unavailable', e.code ?? 'UNKNOWN');
                res.status(503).json({ error: 'Work approval result could not be confirmed. Read history before retrying.', code: 'WORK_APPROVAL_UNAVAILABLE' });
            }
        }
        finally {
            if (c && lifecycleLock)
                try {
                    await c.query('select pg_advisory_unlock(hashtextextended($1,0))', [lifecycleLock]);
                }
                catch {
                    discard = true;
                }
            if (c && sessionLock)
                try {
                    await c.query('select pg_advisory_unlock(hashtextextended($1,0))', [sessionLock]);
                }
                catch {
                    discard = true;
                }
            c?.release(discard);
        }
    };
    const policyView = p => ({ id: p.id, sequence: p.sequence, effectiveFrom: p.effective_from, definition: p.definition, actorId: p.actor_id, activeRole: p.active_role, reason: p.reason, createdAt: p.created_at });
    router.get('/choices', ...config, handle(false, async (c, req) => {
        const q = parse(z.object({ afterWorker: z.string().min(1).max(200).optional(), afterUser: uuid.optional() }).strict(), req.query), p = [], where = buildEmployeeScopeWhere(req, p, 'e');
        p.push(q.afterWorker ?? null);
        const workers = (await c.query(`select e.id,e.employee_id code,e.name,e.status from employees e where ${where} and ($${p.length}::text is null or e.id collate "C">$${p.length} collate "C")order by e.id collate "C" limit 201`, p)).rows;
        const users = (await c.query("select u.id,u.username,coalesce(json_agg(distinct r.name)filter(where r.name is not null),'[]')roles from users u join user_organization_scopes s on s.user_id=u.id left join user_roles ur on ur.user_id=u.id left join roles r on r.id=ur.role_id where u.status='Active'and s.organization_id=$1 and s.legal_entity_id=$2 and s.active and($3::uuid is null or u.id>$3)group by u.id order by u.id limit 201", [...workApprovalScope(req), q.afterUser ?? null])).rows;
        const choices = [];
        for (const u of users.slice(0, 200)) {
            const roles = [];
            for (const role of u.roles.slice(0, 50)) {
                const p = await options.getEffectivePermissionsForUser(c, u.id, role);
                if (['timesheets.approve', 'timesheets.submit', 'projects.view', 'approvals.view', 'employees.view', 'notifications.view'].every(k => p.includes(k)))
                    roles.push(role);
            }
            choices.push({ id: u.id, username: u.username, roles: roles.sort() });
        }
        return { workers: workers.slice(0, 200), nextWorker: workers.length > 200 ? workers[199].id : null, users: choices, nextUser: users.length > 200 ? users[199].id : null, today: (await c.query("select to_char((clock_timestamp()at time zone'UTC')::date,'YYYY-MM-DD')d")).rows[0].d };
    }));
    router.get('/policies', ...config, handle(false, async (c, req) => { const q = parse(z.object({ before: z.coerce.number().int().min(1).max(2147483647).optional() }).strict(), req.query), rows = (await c.query('select *,effective_from::text from work_approval_policy_versions where organization_id=$1 and legal_entity_id=$2 and($3::integer is null or sequence<$3)order by sequence desc limit 11', [...workApprovalScope(req), q.before ?? null])).rows; return { policies: rows.slice(0, 10).map(policyView), nextBefore: rows.length > 10 ? rows[9].sequence : null }; }));
    router.post('/policies', ...config, handle(true, async (c, req) => {
        const d = parse(z.object({ expectedOwnerKey: hash, expectedLatestId: uuid.nullable(), effectiveFrom: date, definition: z.unknown().refine(validWorkApprovalPolicy), reason }).strict(), req.body);
        await lockWorkPolicy(c, req);
        const latest = (await c.query('select *,effective_from::text from work_approval_policy_versions where organization_id=$1 and legal_entity_id=$2 order by sequence desc limit 1', workApprovalScope(req))).rows[0];
        if ((latest?.id ?? null) !== d.expectedLatestId)
            workApprovalFail('WORK_APPROVAL_POLICY_STALE', 'Policy changed. Reload its latest version.');
        const p = [], where = buildEmployeeScopeWhere(req, p, 'e');
        p.push(d.definition.workerIds);
        if ((await c.query(`select e.id from employees e where ${where} and  e.id=any($${p.length}::text[])`, p)).rowCount !== d.definition.workerIds.length)
            workApprovalFail('WORK_APPROVAL_POLICY_SCOPE', 'Every selected worker must be in the current authorized scope.', 403);
        for (const stage of d.definition.stages)
            await workApprovalActor(c, req, stage, null, options);
        if (d.definition.escalationUserId)
            await workApprovalRecipientScope(c,req,d.definition.escalationUserId,d.definition.workerIds,options);
        await setWorkApprovalContext(c, req);
        const id = randomUUID(), saved = (await c.query("insert into work_approval_policy_versions(id,organization_id,legal_entity_id,sequence,effective_from,policy_version,definition,actor_id,active_role,reason)values($1,$2,$3,$4,$5,'work-approval/1',$6,$7,$8,$9)returning *,effective_from::text", [id, ...workApprovalScope(req), (latest?.sequence ?? 0) + 1, d.effectiveFrom, JSON.stringify(d.definition), req.user.sub, req.user.activeRole, d.reason])).rows[0];
        for (const t of d.definition.templates)
            await c.query('insert into work_approval_templates(id,policy_id,event_key,locale,subject,body)values($1,$2,$3,$4,$5,$6)', [randomUUID(), id, t.key, d.definition.locale, t.subject, t.body]);
        await audit(c, req, { module: 'Approvals', action: 'Adopt Work Approval Policy', entityType: 'WorkApprovalPolicy', entityId: id, oldValue: latest ? policyView(latest) : null, newValue: policyView(saved), reason: d.reason, details: 'Explicit prospective selected-worker stages and versioned canonical in-app templates; no new decision right, default, grant, external delivery or protected reopen.' });
        return { status: 201, body: { policy: policyView(saved) } };
    }, {sourceLock:true}));
    router.get('/instances', read, handle(false, async (c, req) => {
        const q = parse(z.object({ after: uuid.optional(), timesheetId: uuid.optional(), current:z.literal('true').optional() })
          .strict().refine(q=>!q.current || (q.timesheetId && !q.after)), req.query);
        const p = [], where = buildEmployeeScopeWhere(req, p, 'e');
        p.push(q.after ?? null, q.timesheetId ?? null, Boolean(q.current));
        const n = p.length, rows = (await c.query(`select i.id from work_approval_instances i
          join employees e on e.id=i.employee_id and e.organization_id=i.organization_id and e.legal_entity_id=i.legal_entity_id
          where ${where} and ($${n-2}::uuid is null or i.id>$${n-2})
            and ($${n-1}::uuid is null or i.timesheet_id=$${n-1})
            and (not $${n}::boolean or i.submission_id=(select s.id from work_submission_evidence s
              where s.timesheet_id=i.timesheet_id order by s.sequence desc limit 1))
          order by i.id limit 21`, p)).rows, instances = [];
        // Keep the strict instance payload compatible with clients that predate the date index.
        const weekEndings = {};
        for (const row of rows.slice(0, 20)) {
            const approval = await scopedWorkApproval(c, req, row.id, options);
            const weekEnding = JSON.parse(approval.i.source_canonical)?.header?.weekEnding;
            if (!z.string().date().safeParse(weekEnding).success)
                workApprovalFail('WORK_APPROVAL_SOURCE_UNAVAILABLE', 'The retained week ending is unavailable.');
            weekEndings[row.id] = weekEnding;
            instances.push(workApprovalView(approval));
        }
        return { instances, weekEndings, nextAfter: rows.length > 20 ? rows[19].id : null };
    }));
    router.get('/instances/:id', read, handle(false, async (c, req) => { parse(z.object({}).strict(), req.query); const id = parse(uuid, req.params.id); return { instance: workApprovalView(await scopedWorkApproval(c, req, id, options, false, true)) }; }));
    router.get('/instances/:id/correction-evidence', read, handle(false, async (c, req) => {
        parse(z.object({}).strict(), req.query);
        if (!canInspectApprovedWorkCorrection(req.user.activeRole, req.user.permissions))
            workApprovalFail('WORK_CORRECTION_INSPECTION_FORBIDDEN','Scoped approval administration permission is required.',403);
        const id = parse(uuid, req.params.id);
        const approval = await scopedWorkApproval(c, req, id, options);
        const evidence=await readApprovedWorkCorrectionEvidence(c,req,approval);
        const reopen=await inspectWorkReopen(c,req,approval,evidence);
        return {correctionEvidence:{...evidence,...(reopen ? {reopen,...(reopen.policyId ? {policyAuthority:'configured'} : {})} : {})}};
    }));
    router.get('/reopen-policy',handle(false,async(c,req)=>{
        parse(z.object({}).strict(),req.query);
        return {policy:await readWorkReopenPolicy(c,req)};
    }));
    router.post('/reopen-policy',handle(true,async(c,req)=>{
        const d=parse(z.object({expectedOwnerKey:hash,expectedLatestId:uuid.nullable(),enabled:z.boolean(),
            reason:z.string().trim().min(3).max(1000)}).strict(),req.body);
        return {status:201,body:{policy:await adoptWorkReopenPolicy(c,req,d,audit)}};
    },{sourceLock:true}));
    router.get('/instances/:id/reopenings',read,handle(false,async(c,req)=>{
        parse(z.object({}).strict(),req.query);
        return {receipt:await readWorkReopenReceipt(c,req,parse(uuid,req.params.id),options)};
    }));
    router.post('/instances/:id/reopenings',read,handle(true,async(c,req)=>{
        const d=parse(z.object({expectedOwnerKey:hash,requestId:uuid,policyId:uuid,inspectionKey:hash,
            reason:z.string().trim().min(3).max(1000)}).strict(),req.body);
        const out=await reopenApprovedWork(c,req,parse(uuid,req.params.id),d,options);
        return {status:out.replayed?200:201,body:out};
    },{sourceLock:true,currentSnapshot:true}));
    router.get('/instances/:id/reassignments',read,handle(false,async(c,req)=>{
        const d=parse(z.object({after:uuid.optional()}).strict(),req.query);
        return {inspection:await inspectWorkReassignment(c,req,parse(uuid,req.params.id),d.after??null,options)};
    }));
    router.post('/instances/:id/reassignments',read,handle(true,async(c,req)=>{
        const d=parse(z.object({expectedOwnerKey:hash,expectedSourceToken:hash,expectedSequence:z.number().int().min(0).max(9),
            expectedPriorId:uuid.nullable(),requestId:uuid,reviewerId:uuid,reason:z.string().trim().min(3).max(1000)}).strict(),req.body);
        const out=await reassignPendingWork(c,req,parse(uuid,req.params.id),d,options);
        return {status:out.replayed?200:201,body:out};
    },{sourceLock:true,currentSnapshot:true}));
    router.post('/instances/:id/decisions', requirePermission('approvals.view'), requirePermission('timesheets.approve'), handle(true, async (c, req) => { const id = parse(uuid, req.params.id), input = parse(z.object({ expectedOwnerKey: hash, expectedSourceToken: hash, expectedSequence: z.number().int().min(0).max(9), expectedReassignmentId:uuid.optional(), requestId: uuid, decision: z.enum(['Approved', 'Rejected']), reason }).strict(), req.body); const { expectedOwnerKey, ...command } = input; const out = await decideWorkApproval(c, req, id, command, options); return { status: out.replayed ? 200 : 201, body: out }; }, {sourceLock:true}));
    router.post('/instances/:id/withdrawals', read, handle(true, async (c, req) => {
        const id = parse(uuid,req.params.id);
        const {expectedOwnerKey,...command} = parse(z.object({
            expectedOwnerKey:hash,expectedSourceToken:hash,expectedSequence:z.number().int().min(0).max(9),requestId:uuid,reason,
        }).strict(),req.body);
        const out = await withdrawWorkApproval(c,req,id,command,options);
        return {status:out.replayed ? 200 : 201,body:out};
    }, {sourceLock:true}));
    const inboxRows = (c, req, filter) => workApprovalInboxRows(c, req, options, filter);
    router.get('/inbox', requirePermission('notifications.view'), handle(false, async (c, req) => { const q = parse(z.object({ after: uuid.optional() }).strict(), req.query), legacy = await inboxRows(c, req, q), overdue=await timedWorkInboxRows(c,req,options,q), period = await periodNoticeInboxRows(c, req, options, q), assignment=await assignmentApprovalInboxRows(c,req,options,q), leave=await leaveApprovalInboxRows(c,req,options,q), commercial=await commercialApprovalInboxRows(c,req,q), billing=await tmBillingInboxRows(c,req,q), invoice=await invoiceBatchInboxRows(c,req,q), retainerNotice=await retainerRiskInboxRows(c,req,q), poNotice=await purchaseOrderRiskInboxRows(c,req,q), marginNotice=await fixedFeeRiskInboxRows(c,req,q,true), riskNotice=await fixedFeeRiskInboxRows(c,req,q), exportNotice=await invoiceExportInboxRows(c,req,q), milestone=await milestoneBillingInboxRows(c,req,q), actionNotice=await invoiceActionInboxRows(c,req,q), reversal=await reversalReviewInboxRows(c,req,q), reversalDecision=await reversalDecisionInboxRows(c,req,q), integrationAlert=await integrationAlertInboxRows(c,req,q), commercialPrompt=await commercialApprovalPromptInboxRows(c,req,q), budgetNotice=await budgetApprovalInboxRows(c,req,q), effectiveAssignment=await assignmentEffectiveInboxRows(c,req,options,q), rows = [...effectiveAssignment,...legacy,...leave,...overdue, ...period,...assignment,...commercial,...billing,...milestone,...invoice,...retainerNotice,...poNotice,...marginNotice,...riskNotice,...exportNotice,...actionNotice,...reversal,...reversalDecision,...integrationAlert,...commercialPrompt,...budgetNotice].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0); if (new Set(rows.map(x => x.id)).size !== rows.length)
        workApprovalFail('WORK_APPROVAL_INBOX_CONFLICT', 'Canonical notice identity requires explicit resolution.'); return { notifications: rows.slice(0, 20), nextAfter: rows.length > 20 ? rows[19].id : null }; }));
    router.post('/inbox/:id/read', requirePermission('notifications.view'), handle(true, async (c, req) => { parse(z.object({ expectedOwnerKey: hash }).strict(), req.body); const id = parse(uuid, req.params.id), legacy = await inboxRows(c, req, { id }), overdue=await timedWorkInboxRows(c,req,options,{id}), period = await periodNoticeInboxRows(c, req, options, { id }), assignment=await assignmentApprovalInboxRows(c,req,options,{id}), leave=await leaveApprovalInboxRows(c,req,options,{id}), commercial=await commercialApprovalInboxRows(c,req,{id}), billing=await tmBillingInboxRows(c,req,{id}), invoice=await invoiceBatchInboxRows(c,req,{id}), retainerNotice=await retainerRiskInboxRows(c,req,{id}), poNotice=await purchaseOrderRiskInboxRows(c,req,{id}), marginNotice=await fixedFeeRiskInboxRows(c,req,{id},true), riskNotice=await fixedFeeRiskInboxRows(c,req,{id}), exportNotice=await invoiceExportInboxRows(c,req,{id}), milestone=await milestoneBillingInboxRows(c,req,{id}), actionNotice=await invoiceActionInboxRows(c,req,{id}), reversal=await reversalReviewInboxRows(c,req,{id}), reversalDecision=await reversalDecisionInboxRows(c,req,{id}), integrationAlert=await integrationAlertInboxRows(c,req,{id}), commercialPrompt=await commercialApprovalPromptInboxRows(c,req,{id}), budgetNotice=await budgetApprovalInboxRows(c,req,{id}), effectiveAssignment=await assignmentEffectiveInboxRows(c,req,options,{id}); if (effectiveAssignment.length + legacy.length + leave.length + overdue.length + period.length + assignment.length + commercial.length + billing.length + milestone.length + invoice.length + retainerNotice.length + poNotice.length + marginNotice.length + riskNotice.length + exportNotice.length + actionNotice.length + reversal.length + reversalDecision.length + integrationAlert.length + commercialPrompt.length + budgetNotice.length !== 1)
        workApprovalFail('WORK_APPROVAL_NOTIFICATION_NOT_FOUND', 'In-app notification is unavailable for the current recipient/scope.', 404);
        const row = [...effectiveAssignment,...legacy,...leave,...overdue, ...period,...assignment,...commercial,...billing,...milestone,...invoice,...retainerNotice,...poNotice,...marginNotice,...riskNotice,...exportNotice,...actionNotice,...reversal,...reversalDecision,...integrationAlert,...commercialPrompt,...budgetNotice][0];
        const unread = {recipientId:id, eventId:row.eventId, readAt:null};
        if (effectiveAssignment.length) {
            const saved = await c.query('insert into assignment_effective_notice_reads(recipient_id,user_id) values($1,$2) on conflict do nothing returning read_at', [id, req.user.sub]);
            if (saved.rowCount) await audit(c, req, {module:'Notifications', action:'Read Effective Assignment Notice',
                entityType:'EffectiveAssignmentNotice', entityId:id, oldValue:unread,
                newValue:{...unread, readAt:saved.rows[0].read_at},
                details:'Acknowledged only the authenticated scoped assignment recipient.'});
            return {notification:(await assignmentEffectiveInboxRows(c,req,options,{id}))[0]};
        }
        const table = budgetNotice.length ? (row.reminder || row.eventKey==='approval.overdue_or_escalated' ? 'commercial_review_stage_notice_reads' : row.kind==='tm-valuation-policy-review'?'tm_valuation_policy_review_notice_reads':row.kind==='contract-term-review'?'contract_term_review_notice_reads':row.kind==='purchase-order-review'?'po_release_review_notice_reads':'budget_approval_notice_reads') : commercialPrompt.length ? 'commercial_approval_prompt_reads' : integrationAlert.length ? 'integration_alert_reads' : (assignment.length || leave.length) && row.eventKey==='approval.overdue_or_escalated' ? 'assignment_leave_overdue_reads' : row.reminder && (leave.length || assignment.length) ? 'assignment_leave_reminder_reads' : leave.length?'leave_approval_reads':overdue.length?'work_approval_overdue_reads':retainerNotice.length ? 'retainer_risk_reads' : poNotice.length ? 'po_risk_reads' : marginNotice.length ? 'service_margin_risk_reads' : riskNotice.length ? 'fixed_fee_risk_reads' : reversalDecision.length ? 'invoice_reversal_decision_reads' : reversal.length ? 'invoice_reversal_review_reads' : milestone.length?'milestone_billing_reads':actionNotice.length?"invoice_action_reads":exportNotice.length?"invoice_export_notice_reads":invoice.length?(row.reminder || row.eventKey==='approval.overdue_or_escalated' ? 'invoice_stage_notice_reads' : 'invoice_batch_approval_reads'):billing.length?"tm_billing_eligibility_reads":commercial.length?(row.reminder || row.eventKey==='approval.overdue_or_escalated' ? 'commercial_stage_notice_reads' : 'commercial_candidate_approval_reads'):assignment.length?'assignment_approval_reads':period.length ? 'work_period_notice_reads' : 'work_approval_reads'; await setWorkApprovalContext(c, req);if(commercial.length)await setCommercialApprovalContext(c,req);if(milestone.length)await setMilestoneBillingInboxContext(c,req);if(actionNotice.length)await setInvoiceActionReadContext(c,req);if(exportNotice.length)await setInvoiceExportNoticeReadContext(c,req);if(invoice.length)await setInvoiceBatchInboxContext(c,req);if(billing.length)await setTmBillingInboxContext(c,req);if(assignment.length)await setAssignmentApprovalContext(c,req); if(leave.length)await setLeaveApprovalContext(c,req); const saved = await c.query(`insert into ${table}(recipient_id,user_id)values($1,$2)on conflict do nothing returning read_at`, [id, req.user.sub]); if (saved.rowCount)
        await audit(c, req, { module: 'Notifications', action: budgetNotice.length?(row.kind==='tm-valuation-policy-review'?'Read Valuation Policy Review Notification':row.kind==='contract-term-review'?'Read Contract Term Review Notification':row.kind==='purchase-order-review'?'Read Purchase Order Review Notification':'Read Budget Approval Notification'):commercialPrompt.length?'Read Commercial Approval Prompt':integrationAlert.length?'Read Provider Degradation Alert':leave.length?'Read Leave Approval Notification':retainerNotice.length?'Read Retainer Risk Notification':poNotice.length?'Read Purchase Order Risk Notification':marginNotice.length?'Read Monthly Margin Risk Notification':riskNotice.length?'Read Fixed Fee Risk Notification':reversalDecision.length?'Read Invoice Reversal Decision Notification':reversal.length?'Read Invoice Reversal Notification':milestone.length?'Read Milestone Billing Notification':actionNotice.length?"Read Invoice Action Notification":exportNotice.length?"Read Invoice Export Notification":invoice.length?"Read Invoice Batch Approval Notification":billing.length?"Read T&M Billing Notification":commercial.length?"Read Commercial Approval Notification":assignment.length?'Read Assignment Approval Notification':period.length ? 'Read Work Period Notice' : 'Read Governed Approval Notification', entityType: budgetNotice.length?(row.kind==='tm-valuation-policy-review'?'TmValuationPolicyReviewNotification':row.kind==='contract-term-review'?'ContractTermReviewNotification':row.kind==='purchase-order-review'?'PurchaseOrderReviewNotification':'BudgetApprovalNotification'):commercialPrompt.length?'CommercialApprovalPromptNotification':integrationAlert.length?'IntegrationAlertNotification':leave.length?'LeaveApprovalNotification':retainerNotice.length?'RetainerRiskNotification':poNotice.length?'PurchaseOrderRiskNotification':marginNotice.length?'MonthlyMarginRiskNotification':riskNotice.length?'FixedFeeRiskNotification':reversalDecision.length?'InvoiceReversalDecisionNotification':reversal.length?'InvoiceReversalReviewNotification':milestone.length?'MilestoneBillingEligibilityNotification':actionNotice.length?"InvoiceActionNotification":exportNotice.length?"InvoiceExportNotification":invoice.length?"InvoiceBatchApprovalNotification":billing.length?"TmBillingEligibilityNotification":commercial.length?"CommercialApprovalNotification":assignment.length?'AssignmentApprovalNotification':period.length ? 'WorkPeriodNoticeNotification' : 'WorkApprovalNotification', entityId: id, oldValue:unread, newValue:{...unread, readAt:saved.rows[0].read_at}, details: 'Acknowledged only this authenticated scoped recipient record.' }); return { notification: (budgetNotice.length?await budgetApprovalInboxRows(c,req,{id}):commercialPrompt.length?await commercialApprovalPromptInboxRows(c,req,{id}):integrationAlert.length?await integrationAlertInboxRows(c,req,{id}):leave.length?await leaveApprovalInboxRows(c,req,options,{id}):overdue.length?await timedWorkInboxRows(c,req,options,{id}):retainerNotice.length?await retainerRiskInboxRows(c,req,{id}):poNotice.length?await purchaseOrderRiskInboxRows(c,req,{id}):marginNotice.length?await fixedFeeRiskInboxRows(c,req,{id},true):riskNotice.length?await fixedFeeRiskInboxRows(c,req,{id}):reversalDecision.length?await reversalDecisionInboxRows(c,req,{id}):reversal.length?await reversalReviewInboxRows(c,req,{id}):milestone.length?await milestoneBillingInboxRows(c,req,{id}):actionNotice.length?await invoiceActionInboxRows(c,req,{id}):exportNotice.length?await invoiceExportInboxRows(c,req,{id}):invoice.length?await invoiceBatchInboxRows(c,req,{id}):billing.length?await tmBillingInboxRows(c,req,{id}):commercial.length?await commercialApprovalInboxRows(c,req,{id}):assignment.length?await assignmentApprovalInboxRows(c,req,options,{id}):period.length ? await periodNoticeInboxRows(c, req, options, { id }) : await inboxRows(c, req, { id }))[0] }; }));
    registerReversalDecisions(router,{handle,requirePermission,audit});
    registerCanonicalDelegationRoutes(router,options,{handle,parse,uuid,hash,reason});
    registerLeaveApprovalRoutes(router,options,{config,handle,parse,uuid,hash,date,reason});
    registerAssignmentApprovalRoutes(router,options,{config,handle,parse,uuid,hash,date,reason});
    registerPeriodNoticeRoutes(router, options, { config, handle, parse, uuid, hash, date, reason });
    return router;
};
