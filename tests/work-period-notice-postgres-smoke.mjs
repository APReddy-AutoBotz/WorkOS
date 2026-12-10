import {expectedMigrationsFrom, includeReleaseGrant} from './support/expected-migrations.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { processScheduledPeriodNotices } from '../server/modules/notifications/work-period-notice-worker.mjs';
import { runMigrations } from '../server/migrate.mjs';
import { commercialFixture as f, withCommercialDatabase, migrateCommercialDatabase, withCommercialApi,
    withCommercialMigrationsThrough } from './support/commercial-drafting-test.mjs';
import { NOTICE_BASE as base, noticeDefinition, seedPeriodNotices, configurePeriodNotices, previewPeriodNotice, evaluatePeriodNotice, withPrePeriodNoticeMigrations } from './support/work-period-notice-test.mjs';
import { readApprovalOwner, prepareStagedWork, submitStagedWork, adoptStagedPolicy, workApprovalWorkers as workers, stagedWorkEntries } from './support/work-approval-test.mjs';
const table = async (p, t) => (await p.query(`select to_jsonb(t)v from ${t} t order by to_jsonb(t)::text`)).rows, tables = ['work_period_notice_policies', 'work_period_notice_templates', 'work_period_notice_runs', 'work_period_notice_events', 'work_period_notice_recipients', 'work_period_notice_deliveries', 'work_period_notice_reads'];
await withCommercialDatabase(async ({ pool }) => withPrePeriodNoticeMigrations(async (rootDir) => { await runMigrations({ pool, rootDir, logger: { log() { } } }); await seedPeriodNotices(pool); const keep = ['timesheets', 'timesheet_entries', 'work_submission_evidence', 'work_submission_decisions', 'work_approval_policy_versions', 'work_approval_instances', 'work_approval_events', 'approval_records', 'notification_events', 'notification_delivery_attempts', 'role_permissions', 'work_capture_policy_versions'], before = Object.fromEntries(await Promise.all(keep.map(async (t) => [t, await table(pool, t)]))); assert.deepEqual((await migrateCommercialDatabase(pool)).applied, expectedMigrationsFrom('064_wos04_work_period_notices'));
await includeReleaseGrant(pool, before.role_permissions);
 for (const t of tables)
    assert.deepEqual(await table(pool, t), []); for (const t of keep)
    assert.deepEqual(await table(pool, t), before[t], t + ' neutral upgrade'); assert.deepEqual((await migrateCommercialDatabase(pool)).applied, []); }));
for (const mode of ['due', 'overdue'])
    await withCommercialDatabase(async ({ pool, databaseUrl }) => {
        await migrateCommercialDatabase(pool);
        const fx = await seedPeriodNotices(pool, mode), { identities } = fx, diagnostics = [];
        const eventKey = 'work_period.submission_' + mode;
        const channelPath = '/api/notifications/work-period-channels/' + eventKey;
        await withCommercialApi({ databaseUrl, identities, onServerError: s => diagnostics.push(s), timeZone: 'Pacific/Kiritimati' }, async ({ request }) => {
            const release = await request('/api/organization-setup/module-releases/notifications', {
                method: 'PUT', body: { enabled: true, expectedRevision: 0, evidence: 'Synthetic release rehearsal' },
            });
            assert.equal(release.status, 201, JSON.stringify(release.body));
            const writePolicy = (channel, body, options = {}) =>
                request(channelPath + '/' + channel, { method: 'PUT', body, ...options });
            const policy = {
                expectedOrganizationId: f.organizationId, expectedLegalEntityId: f.legalEntityId, expectedRevision: 0,
                mode: mode === 'due' ? 'Optional' : 'Required', locale: 'en-GB',
                subject: 'Work-period notice', body: 'Open the signed-in workspace for your work-period notice.',
                reason: 'Synthetic work-period channel policy',
            };
            assert.equal((await writePolicy('Email', policy, { identity: identities.first })).status, 403);
            assert.equal((await writePolicy('Email', { ...policy, expectedLegalEntityId: f.otherLegalEntityId })).status, 409);
            assert.equal((await writePolicy('Email', { ...policy, body: '{{workerCode}}' })).status, 400);
            assert.equal((await writePolicy('Email', policy)).status, 201);
            assert.equal((await writePolicy('Email', policy)).status, 409);
            assert.equal((await writePolicy('Teams', { ...policy, mode: 'Optional' })).status, 201);
            assert.equal((await request(channelPath)).body.policies.length, 2);
            const otherEvent = mode === 'due' ? 'overdue' : 'due';
            assert.deepEqual((await request('/api/notifications/work-period-channels/work_period.submission_' + otherEvent)).body.policies, []);
            assert.deepEqual((await request('/api/notifications/protected-approval-channels')).body.policies, []);
            const none = await previewPeriodNotice(request, fx);
            assert.equal(none.status, 200, JSON.stringify(none.body));
            assert.equal(none.body.preview.state, 'unconfigured');
            assert.equal((await previewPeriodNotice(request, fx, identities.first)).status, 403);
            await assert.rejects(pool.query("insert into work_period_notice_policies(id,organization_id,legal_entity_id,sequence,effective_from,definition,actor_id,active_role,reason)values($1,$2,$3,1,$4,$5,$6,'Admin','Synthetic unsupported direct SQL')", [randomUUID(), f.organizationId, f.legalEntityId, fx.today, JSON.stringify(noticeDefinition(identities, mode)), identities.manager.id]), { code: 'WDN01' });
            const overflowing=noticeDefinition(identities,mode);overflowing.templates[1].body=Array(530).fill('{{workerCode}}').join(' ');const invalid=await request(base+'/policies',{method:'POST',body:{expectedOwnerKey:await readApprovalOwner(request,identities.manager),expectedLatestId:null,effectiveFrom:fx.today,definition:overflowing,reason:'Synthetic expansion contract regression'}});assert.equal(invalid.status,400);assert.equal((await table(pool,'work_period_notice_policies')).length,0);assert.equal((await pool.query('select valid_work_period_notice_definition($1::jsonb)ok',[JSON.stringify(overflowing)])).rows[0].ok,false);assert.equal((await pool.query("select work_period_notice_units('🙂')n")).rows[0].n,2);assert.equal((await pool.query("select work_period_notice_units('')n")).rows[0].n,0);
        const configured = await configurePeriodNotices(request, fx, { ...noticeDefinition(identities, mode), workerIds: Object.values(workers).sort() });
            let p = (await previewPeriodNotice(request, fx)).body.preview;
            assert.equal(p.state, mode, JSON.stringify(p));
            assert.equal(p.eventKey, 'work_period.submission_' + mode);
            assert.equal(p.recipientReasons.length, mode === 'due' ? 1 : 2);
            const snapshot = async () => Object.fromEntries(await Promise.all(['timesheets', 'timesheet_entries', 'work_submission_evidence', 'work_submission_decisions', 'work_approval_instances', 'work_approval_transitions', 'work_approval_events', 'approval_records', 'project_allocations', 'worker_capacity_versions', 'notification_events', 'notification_delivery_attempts'].map(async (t) => [t, await table(pool, t)]))), old = await snapshot(), counts = async () => Object.fromEntries(await Promise.all(tables.slice(2).map(async (t) => [t, await table(pool, t)]))), empty = await counts(), key = randomUUID();
            assert.equal((await evaluatePeriodNotice(request, fx, p, key, { recipients: [identities.manager.id] })).status, 400);
            assert.deepEqual(await counts(), empty);
            await pool.query("update users set status='Inactive'where id=$1", [identities.first.id]);
            assert.equal((await evaluatePeriodNotice(request, fx, p, key)).status, 409);
            assert.deepEqual(await counts(), empty);
            await pool.query("update users set status='Active'where id=$1", [identities.first.id]);
            assert.equal((await request(base + '/preview?' + new URLSearchParams({ employeeId: fx.workerId, periodId: fx.periodId, asOf: '2099-01-01T00:00:00Z' }))).status, 400);
            assert.equal((await evaluatePeriodNotice(request, fx, p, key, { checkedAt: '2099-01-01T00:00:00Z' })).status, 400);
            assert.deepEqual(await counts(), empty);
            if (mode === 'overdue') {
                await pool.query('update user_organization_scopes set active=false where user_id=$1', [identities.second.id]);
                assert.equal((await evaluatePeriodNotice(request, fx, p, key)).status, 409);
                assert.deepEqual(await counts(), empty);
                await pool.query('update user_organization_scopes set active=true where user_id=$1', [identities.second.id]);
                await pool.query('delete from user_roles where user_id=$1', [identities.second.id]);
                assert.equal((await evaluatePeriodNotice(request, fx, p, key)).status, 409);
                assert.deepEqual(await counts(), empty);
                await pool.query("insert into user_roles(user_id,role_id)select $1,id from roles where name='Admin'", [identities.second.id]);
            }
            const ambiguousId = randomUUID();
            await assert.rejects(pool.query("insert into users(id,username,email,status,employee_record_id,employee_id)values($1,$2,$3,'Active',$4,$4)", [ambiguousId, 'synthetic-ambiguous-' + ambiguousId, 'synthetic-' + ambiguousId + '@example.test', fx.workerId]), { code: '23505' });
            assert.deepEqual(await counts(), empty, 'existing unique worker-account relationship prevents ambiguous linking');
            await pool.query("insert into notification_preferences(employee_id,event_type,in_app,email,teams)values($1,$2,false,$3,false)", [fx.workerId, p.eventKey, mode === 'due']);
            await pool.query(`create function synthetic_notice_delivery_failure()returns trigger language plpgsql as $$begin raise exception 'Synthetic protected InApp delivery persistence failure';end$$;create trigger synthetic_notice_delivery_failure before insert on work_period_notice_deliveries for each row execute function synthetic_notice_delivery_failure()`);
            try {
                assert.equal((await evaluatePeriodNotice(request, fx, p, key)).status, 503);
                assert.deepEqual(await counts(), empty);
                assert.deepEqual(await table(pool, 'work_period_channel_deliveries'), []);
            }
            finally {
                await pool.query('drop trigger synthetic_notice_delivery_failure on work_period_notice_deliveries');
                await pool.query('drop function synthetic_notice_delivery_failure()');
            }
            await pool.query('update employees set employee_id=$1 where id=$2',['x'.repeat(201),fx.workerId]);const unsupported=(await previewPeriodNotice(request,fx)).body.preview;assert.equal((await evaluatePeriodNotice(request,fx,unsupported)).status,422);assert.deepEqual(await counts(),empty,'Unsupported rendered metadata leaves no protected success fragments');await pool.query('update employees set employee_id=$1 where id=$2',[fx.workerId,fx.workerId]);
        const fault = mode === 'overdue' ? `if exists(select 1 from work_period_notice_recipients where event_id=new.event_id)then raise exception 'Synthetic second recipient failure';end if;` : `raise exception 'Synthetic first recipient failure';`;
            await pool.query(`create function synthetic_notice_recipient_failure()returns trigger language plpgsql as $$begin ${fault}return new;end$$;create trigger synthetic_notice_recipient_failure before insert on work_period_notice_recipients for each row execute function synthetic_notice_recipient_failure()`);
            try {
                assert.equal((await evaluatePeriodNotice(request, fx, p, key)).status, 503);
                assert.deepEqual(await counts(), empty);
                assert.deepEqual(await table(pool, 'work_period_channel_deliveries'), []);
            }
            finally {
                await pool.query('drop trigger synthetic_notice_recipient_failure on work_period_notice_recipients');
                await pool.query('drop function synthetic_notice_recipient_failure()');
            }
            const evaluationAudits = async () => (await pool.query(`
                select entity_id,user_id,active_role,source,organization_id,legal_entity_id,
                    operation_id,correlation_id,reason,old_value,new_value,created_at
                from audit_logs
                where module='Notifications' and action='Evaluate Work Period Notice'
                    and entity_type='WorkPeriodNoticeRun'
                order by created_at,entity_id
            `)).rows;
            const assertEvaluationAudit = async (result, expectedCount) => {
                const receipt = result.body.receipt;
                const audits = await evaluationAudits();
                assert.equal(audits.length, expectedCount);
                const audit = audits.find(row => row.entity_id === receipt.id);
                assert(audit, 'the evaluation should have its own audit record');
                assert.deepEqual(
                    [audit.user_id, audit.active_role, audit.source, audit.organization_id, audit.legal_entity_id],
                    [identities.manager.id, identities.manager.role, 'Web', f.organizationId, f.legalEntityId],
                );
                assert.equal(audit.operation_id, result.response.headers.get('x-operation-id'));
                assert.equal(audit.correlation_id, result.response.headers.get('x-correlation-id'));
                assert.equal(audit.operation_id, receipt.operationId);
                assert.equal(audit.correlation_id, receipt.correlationId);
                assert.equal(audit.reason, receipt.reason);
                assert.equal(audit.old_value, null);
                assert.deepEqual(audit.new_value, receipt);
                assert(Number.isFinite(audit.created_at.getTime()));
            };

            await pool.query(`
                create function synthetic_notice_audit_failure() returns trigger language plpgsql as $$
                begin
                    if new.action='Evaluate Work Period Notice' then
                        raise exception 'Synthetic deadline evaluation audit failure';
                    end if;
                    return new;
                end $$;
                create trigger synthetic_notice_audit_failure before insert on audit_logs
                for each row execute function synthetic_notice_audit_failure();
            `);
            try {
                const failed = await evaluatePeriodNotice(request, fx, p, key);
                assert.equal(failed.status, 503, JSON.stringify(failed.body));
                assert.deepEqual(await counts(), empty);
                assert.deepEqual(await table(pool, 'work_period_channel_deliveries'), []);
                assert.deepEqual(await evaluationAudits(), []);
            } finally {
                await pool.query('drop trigger synthetic_notice_audit_failure on audit_logs');
                await pool.query('drop function synthetic_notice_audit_failure()');
            }

            const race = await Promise.all([evaluatePeriodNotice(request, fx, p, key), evaluatePeriodNotice(request, fx, p, key)]);
            assert.deepEqual(race.map(r => r.status).sort(), [200, 201]);
            assert.deepEqual(race[0].body.receipt, race[1].body.receipt);
            assert.equal(race[0].body.receipt.outcome.disposition, 'Emitted');
            const emitted = race[0].body.receipt;
            await assertEvaluationAudit(race.find(result => result.status === 201), 1);
            assert.equal((await table(pool, 'work_period_notice_events')).length, 1);
            assert.equal((await table(pool, 'work_period_notice_recipients')).length, mode === 'due' ? 1 : 2);
            assert.equal((await table(pool, 'work_period_notice_deliveries')).length, mode === 'due' ? 1 : 2);
            const { rows: workerChannels } = await pool.query(
                `select channel, channel_decision, status from work_period_channel_deliveries
                  where event_id=$1 and account_id=$2 order by channel`, [emitted.outcome.eventId, identities.first.id],
            );
            assert.deepEqual(workerChannels, [
                { channel: 'Email', channel_decision: mode === 'due' ? 'Enabled' : 'Required', status: 'Pending' },
                { channel: 'Teams', channel_decision: 'SuppressedPreference', status: 'Suppressed' },
            ]);
            const channelRows = await table(pool, 'work_period_channel_deliveries');
            assert.equal(channelRows.length, mode === 'due' ? 2 : 4);
            assert(channelRows.every(row => row.v.event_id === emitted.outcome.eventId));
            await assert.rejects(pool.query(`
                insert into work_period_channel_deliveries
                select (jsonb_populate_record(null::work_period_channel_deliveries,
                    to_jsonb(d) || jsonb_build_object('id', gen_random_uuid(), 'account_id', $2::uuid))).*
                from work_period_channel_deliveries d where event_id=$1 limit 1
            `, [emitted.outcome.eventId, identities.manager.id]), { code: 'WDN03' });
            assert.deepEqual(await snapshot(), old);
            assert.equal((await evaluatePeriodNotice(request, fx, p, key, { reason: 'Different intent' })).status, 409);
            assert.equal((await evaluatePeriodNotice(request, fx, p)).status, 409);
            p = (await previewPeriodNotice(request, fx)).body.preview;
            const again = await evaluatePeriodNotice(request, fx, p);
            assert.equal(again.status, 201, JSON.stringify(again.body));
            assert.equal(again.body.receipt.outcome.disposition, 'Existing');
            assert.equal(again.body.receipt.outcome.eventId, emitted.outcome.eventId);
            await assertEvaluationAudit(again, 2);
            assert.equal((await table(pool, 'work_period_notice_events')).length, 1);
            assert.deepEqual(await table(pool, 'work_period_channel_deliveries'), channelRows);
            const inbox = await request('/api/v1/work-approvals/inbox', { identity: identities.first });
            assert.equal(inbox.status, 200, JSON.stringify(inbox.body));
            const notice = inbox.body.notifications.find(n => n.kind === 'work-period');
            assert(notice);
            assert.equal(notice.eventKey, 'work_period.submission_' + mode);
            assert.equal(notice.deliveryStatus, 'Delivered');
            const ack = await request('/api/v1/work-approvals/inbox/' + notice.id + '/read', { method: 'POST', identity: identities.first, body: { expectedOwnerKey: inbox.body.ownerKey } });
            assert.equal(ack.status, 200, JSON.stringify(ack.body));
            assert(ack.body.notification.readAt);
            assert.equal((await request('/api/v1/work-approvals/inbox/' + notice.id + '/read', { method: 'POST', body: { expectedOwnerKey: await readApprovalOwner(request, identities.manager) } })).status, 404);
            // Real accepted source with a pending PR77 stage suppresses the missing-submission producer.
            await prepareStagedWork(request, identities, fx.today);
            await adoptStagedPolicy(request, identities, fx.today);
            const submitted = await submitStagedWork(request, identities.first, fx.today);
            assert.equal(submitted.instance.state.status, 'Pending');
            const accepted = (await previewPeriodNotice(request, fx)).body.preview;
            assert.equal(accepted.state, 'accepted', JSON.stringify(accepted));
            assert.equal(accepted.eventKey, null);
            const suppressed = await evaluatePeriodNotice(request, fx, accepted);
            assert.equal(suppressed.status, 201, JSON.stringify(suppressed.body));
            assert.equal(suppressed.body.receipt.outcome.disposition, 'NoEvent');
            await assertEvaluationAudit(suppressed, 3);
            assert.equal((await table(pool, 'work_period_notice_events')).length, 1);
            // Both import aliases retain real accepted zero work and create no missing-submission event.
            for (const versioned of [false, true]) {
                const employeeId = versioned ? workers.versionedImport : workers.legacyImport, other = { ...fx, workerId: employeeId }, url = (versioned ? '/api/v1' : '/api') + '/imports/timesheets/apply', row = { employeeId, weekEnding: fx.today, workType: 'Non-client Work', categoryCode: 'CAT0', date: fx.today, hours: '0', billable: false, status: 'Submitted', remark: 'Synthetic zero accepted source' }, importKey = randomUUID(), call = (dryRun = false, key = importKey) => request(url, { method: 'POST', identity: identities.requester, headers: versioned ? { 'Idempotency-Key': key } : {}, body: { fileName: 'synthetic-notice-source.csv', rows: [row], ...(versioned ? { schemaVersion: 'timesheet-import/1', dryRun } : {}) } });
                if (versioned) {
                    const before = await table(pool, 'timesheets');
                    assert.equal((await call(true, randomUUID())).body.validRows, 1);
                    assert.deepEqual(await table(pool, 'timesheets'), before);
                }
                const imported = await call();
                assert.equal(imported.body.validRows, 1, JSON.stringify(imported.body));
                if (versioned)
                    assert.deepEqual((await call()).body, imported.body);
                const v = (await previewPeriodNotice(request, other)).body.preview;
                assert.equal(v.state, 'accepted', JSON.stringify(v));
                assert.equal(v.eventKey, null);
            }
            // Current rejection/correction lineage is explicitly unavailable, rather than inferred missing work.
            const corrected = { ...fx, workerId: workers.optional }, pending = await submitStagedWork(request, identities.optional, fx.today), rejected = await request('/api/v1/work-approvals/instances/' + pending.instance.id + '/decisions', { method: 'POST', body: { expectedOwnerKey: await readApprovalOwner(request, identities.manager), expectedSourceToken: pending.instance.sourceToken, expectedSequence: 0, requestId: randomUUID(), decision: 'Rejected', reason: 'Synthetic correction lineage' } });
            assert.equal(rejected.status, 201, JSON.stringify(rejected.body));
            assert.equal((await previewPeriodNotice(request, corrected)).body.preview.state, 'unavailable');
            assert.equal((await request('/api/timesheets', { method: 'POST', identity: identities.optional, body: { employee_id: workers.optional, week_ending: fx.today, status: 'Draft', entries: stagedWorkEntries(fx.today, '0.5') } })).status, 200);
            assert.equal((await previewPeriodNotice(request, corrected)).body.preview.state, 'unavailable');
            // Queue a real submission before evaluation on the shared lifecycle lock. The latter must see it.
            const raceFx = { ...fx, workerId: workers.correction }, racePreview = (await previewPeriodNotice(request, raceFx)).body.preview, blocker = await pool.connect();
            let held = false;
            try {
                await blocker.query('begin');
                held = true;
                await blocker.query('select pg_advisory_xact_lock(hashtextextended($1,0))', ['commercial-lifecycle:' + f.organizationId + ':' + f.legalEntityId]);
                const pendingSubmit = submitStagedWork(request, identities.correction, fx.today);
                let waiting = false;
                for (let n = 0; n < 100; n++) {
                    const v = (await pool.query("select count(*)::int n from pg_locks l join pg_stat_activity a on a.pid=l.pid where a.datname=current_database()and l.locktype='advisory'and not l.granted")).rows[0].n;
                    if (v) {
                        waiting = true;
                        break;
                    }
                    await new Promise(r => setTimeout(r, 20));
                }
                assert(waiting, 'real source submit is queued before evaluation');
                const pendingNotice = evaluatePeriodNotice(request, raceFx, racePreview);
                await new Promise(r => setTimeout(r, 50));
                await blocker.query('commit');
                held = false;
                assert((await pendingSubmit).instance);
                assert.equal((await pendingNotice).status, 409);
                assert.equal((await previewPeriodNotice(request, raceFx)).body.preview.state, 'accepted');
                assert.equal((await pool.query('select count(*)::int n from work_period_notice_events e join work_period_notice_runs r on r.id=e.run_id where r.employee_id=$1', [workers.correction])).rows[0].n, 0);
            }
            finally {
                if (held)
                    await blocker.query('rollback');
                blocker.release();
            }
            // No retained identity is fabricated for a legacy Submitted header.
            await pool.query("insert into timesheets(employee_id,week_ending,status,organization_id,legal_entity_id)values($1,$2,'Submitted',$3,$4)", [workers.locked, fx.today, f.organizationId, f.legalEntityId]);
            assert.equal((await previewPeriodNotice(request, { ...fx, workerId: workers.locked })).body.preview.state, 'unavailable');
            // Cursor history/replay are immutable observations, and never add another phase delivery.
            for (let i = 0; i < 9; i++)
                assert.equal((await evaluatePeriodNotice(request, fx, accepted)).status, 201);
            const history = await request(base + '/history?' + new URLSearchParams({ employeeId: fx.workerId, periodId: fx.periodId }));
            assert.equal(history.body.receipts.length, 10);
            assert.equal(history.body.nextBefore, history.body.receipts.at(-1).sequence);
            const older = await request(base + '/history?' + new URLSearchParams({ employeeId: fx.workerId, periodId: fx.periodId, before: String(history.body.nextBefore) }));
            assert(older.body.receipts.length > 0);
            assert.equal(older.body.nextBefore, null);
            assert.equal((await table(pool, 'work_period_notice_events')).length, 1);
            const futureDefinition = { ...noticeDefinition(identities, mode), workerIds: [] }, future = (await request(base + '/choices')).body.periods.find(x => x.id === 'synthetic-category-next'), adopt = await request(base + '/policies', { method: 'POST', body: { expectedOwnerKey: await readApprovalOwner(request, identities.manager), expectedLatestId: configured.policy.id, effectiveFrom: future.starts_on, definition: futureDefinition, reason: 'Synthetic explicit future retirement' } });
            assert.equal(adopt.status, 201, JSON.stringify(adopt.body));
            assert.equal((await previewPeriodNotice(request, fx)).body.preview.policy.id, configured.policy.id);
            assert.equal((await request(base + '/policies', { method: 'POST', body: { expectedOwnerKey: await readApprovalOwner(request, identities.manager), expectedLatestId: configured.policy.id, effectiveFrom: future.ends_on, definition: futureDefinition, reason: 'Synthetic stale adoption' } })).status, 409);
            for (const t of tables) {
                const row = (await pool.query(`select * from ${t} limit 1`)).rows[0];
                if (row)
                    await assert.rejects(pool.query(`delete from ${t} where ${t === 'work_period_notice_reads' ? 'recipient_id' : 'id'}=$1`, [row[t === 'work_period_notice_reads' ? 'recipient_id' : 'id']]));
            }
            console.log(JSON.stringify({ mode, sourcePolicy: configured.capture.id, noticePolicy: configured.policy.id, emitted: emitted.id, pendingAcceptedSuppressed: true, zeroImportAliasesSuppressed: true, sourceRaceSuppressed: true, sourceUnchangedByProducer: true }));
        }).catch(e => { console.error('Synthetic deadline notice API diagnostic:', diagnostics.join('').slice(-2600)); throw e; });
        if (mode === 'overdue') {
            await withCommercialApi({ databaseUrl, identities, runBackgroundWorkers: true,
                onServerError: s => diagnostics.push(s) }, async ({ request }) => {
                const finished = () => pool.query(`
                    select account_id, channel, status from work_period_channel_deliveries
                    where channel='Email' order by status
                `).then(result => result.rows);
                const deadline = Date.now() + 45_000;
                let email = await finished();
                while (Date.now() < deadline && email.some(row => row.status === 'Pending' || row.status === 'Sending')) {
                    await wait(400);
                    email = await finished();
                }
                assert.deepEqual(email, [
                    { account_id: identities.first.id, channel: 'Email', status: 'Accepted' },
                    { account_id: identities.second.id, channel: 'Email', status: 'Suppressed' },
                ]);
                const monitored = await request(channelPath + '/attempts');
                assert.equal(monitored.status, 200, JSON.stringify(monitored.body));
                assert.equal(monitored.body.attempts.length, 1);
                assert.equal(monitored.body.attempts[0].outcome, 'Accepted');
                assert.equal((await request(channelPath)).body.unroutableAttempts, 1);
                assert.equal((await request(channelPath + '/attempts', { identity: identities.first })).status, 403);
                console.log('Required work-period Email dispatched once through the normal mock provider; an unlinked owner retained the protected in-app notice.');
            }).catch(e => { console.error('Synthetic deadline channel API diagnostic:', diagnostics.join('').slice(-2600)); throw e; });
        }
    });
await withCommercialDatabase(async ({ pool, databaseUrl }) => {
    await withCommercialMigrationsThrough(161, rootDir => runMigrations({ pool, rootDir, logger: { log() {} } }));
    const fx = await seedPeriodNotices(pool, 'overdue'), { identities } = fx;
    await withCommercialApi({ databaseUrl, identities }, async ({ request }) => {
        const definition = {
            ...noticeDefinition(identities, 'overdue'),
            escalationOwner: { userId: identities.first.id, role: 'Employee' },
        };
        await configurePeriodNotices(request, fx, definition);
        const invalidDefinition = {
            ...definition,
            escalationOwner: { ...definition.escalationOwner, userId: 'ABCDEF01-1111-4111-8111-111111111111' },
        };
        const { rows: [valid] } = await pool.query(
            'select valid_work_period_notice_definition($1::jsonb) as ok', [JSON.stringify(invalidDefinition)],
        );
        assert.equal(valid.ok, false);
        const p = (await previewPeriodNotice(request, fx)).body.preview;
        assert.deepEqual(p.recipientReasons, [
            { userId: identities.first.id, reasons: ['affected_worker', 'configured_escalation_owner'] },
        ]);
        assert.equal((await evaluatePeriodNotice(request, fx, p)).status, 201);
        assert.equal((await table(pool, 'work_period_notice_recipients')).length, 1);
        assert.equal((await table(pool, 'work_period_notice_deliveries')).length, 1);
        const snapshot = () => Promise.all(tables.map(name => table(pool, name)));
        const before = await snapshot();
        assert.deepEqual((await migrateCommercialDatabase(pool)).applied,
            expectedMigrationsFrom('162_wos07_work_period_external_channels'));
        assert.deepEqual(await snapshot(), before);
        assert.deepEqual(await table(pool, 'work_period_channel_deliveries'), []);
        assert.deepEqual((await migrateCommercialDatabase(pool)).applied, []);
        await pool.query("update reporting_periods set code=code||'-changed' where id=$1", [fx.periodId]);
        const changed = (await previewPeriodNotice(request, fx)).body.preview;
        assert.equal(changed.state, 'unavailable');
        assert.match(changed.unavailableReason, /lineage changed/);
        assert.equal((await evaluatePeriodNotice(request, fx, changed)).status, 409);
        await pool.query("update reporting_periods set status='Approval Closed' where id=$1", [fx.periodId]);
        const closed = (await previewPeriodNotice(request, fx)).body.preview;
        assert.equal(closed.state, 'unavailable');
        assert.match(closed.unavailableReason, /closed-period/);
        assert.equal((await evaluatePeriodNotice(request, fx, closed)).status, 409);
        assert.equal((await table(pool, 'work_period_notice_events')).length, 1);
    });
});

async function waitForSchedule(check, logs = []) {
    const end = Date.now() + 46_000;
    while (Date.now() < end) {
        const value = await check();
        if (value) return value;
        await wait(150);
    }
    assert.fail('Scheduled work-period notice was not observed before the polling deadline. ' +
        logs.join('').split('\n').filter(line => line.includes('work-period-notice-scheduling-')).slice(-5).join('\n'));
}

await Promise.all(['due','overdue'].map(mode => withCommercialDatabase(async ({pool, databaseUrl}) => {
    await withCommercialMigrationsThrough(228, rootDir => runMigrations({pool, rootDir, logger:{log(){}}}));
    const fx = await seedPeriodNotices(pool, mode), {identities} = fx;
    let previous;
    await withCommercialApi({databaseUrl, identities}, async ({request}) => {
        await configurePeriodNotices(request, fx, {...noticeDefinition(identities, mode),
            workerIds: [fx.workerId, workers.correction].sort()});
        const other = {...fx, workerId: workers.correction};
        const preview = (await previewPeriodNotice(request, other)).body.preview;
        assert.equal((await evaluatePeriodNotice(request, other, preview)).status, 201);
        previous = await table(pool, 'work_period_notice_runs');
        assert.equal(previous.length, 1);
        assert.equal(previous[0].v.actor_id, identities.manager.id);
    });
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied, expectedMigrationsFrom('229_wos07_scheduled_work_period_notices'));
    assert.deepEqual(await table(pool, 'work_period_notice_runs'), previous);
    assert.equal(await processScheduledPeriodNotices(pool, {}, '2999-12-31'), null);
    assert.equal(await processScheduledPeriodNotices(pool, {}, '2026-02-30'), null);
    assert.deepEqual(await table(pool, 'work_period_notice_runs'), previous);
    const sourceTables = ['timesheets','timesheet_entries','work_submission_evidence','work_approval_instances','approval_records'];
    const sourceState = () => Promise.all(sourceTables.map(t => table(pool, t)));
    const before = await sourceState(), logs = [];
    if (mode === 'overdue') await pool.query('update user_organization_scopes set active=false where user_id=$1', [identities.second.id]);
    const options = {databaseUrl, identities, runBackgroundWorkers: true, workPeriodNoticesFrom: fx.today,
        onServerError: chunk => logs.push(chunk)};
    await withCommercialApi(options, async ({request}) => {
        if (mode === 'overdue') {
            await waitForSchedule(() => logs.join('\n').includes('work-period-notice-scheduling-unavailable'));
            assert.deepEqual(await table(pool, 'work_period_notice_runs'), previous);
            assert.equal((await table(pool, 'work_period_notice_events')).length, 1);
            await pool.query('update user_organization_scopes set active=true where user_id=$1', [identities.second.id]);
        }
        const race = async () => {
            const event = await waitForSchedule(async () => (await pool.query(
                'select * from work_period_notice_events where employee_id=$1', [fx.workerId])).rows[0], logs);
            assert.equal(event.event_key, 'work_period.submission_' + mode);
            assert.equal(event.policy_class, mode === 'overdue' ? 'CONTROL_MANDATORY' : 'ACTION_REQUIRED');
            assert.equal(event.organization_id, f.organizationId);
            assert.equal(event.legal_entity_id, f.legalEntityId);
            const {rows: [run]} = await pool.query('select * from work_period_notice_runs where id=$1', [event.run_id]);
            assert.equal(run.actor_id, null);
            assert.equal(run.active_role, 'System');
            assert.equal(run.outcome.disposition, 'Emitted');
            const {rows: [audit]} = await pool.query(`
                select user_id,active_role,source,operation_id,correlation_id,organization_id,legal_entity_id
                from audit_logs where entity_type='WorkPeriodNoticeRun' and entity_id=$1`, [run.id]);
            assert.deepEqual(audit, {user_id:'system', active_role:'System', source:'System', operation_id:event.operation_id,
                correlation_id:event.correlation_id, organization_id:f.organizationId, legal_entity_id:f.legalEntityId});
            const {rows: recipients} = await pool.query(`
                select n.user_id,n.reasons,n.channel_decision,d.status
                from work_period_notice_recipients n join work_period_notice_deliveries d on d.recipient_id=n.id
                where n.event_id=$1 order by n.reasons[1]`, [event.id]);
            assert.deepEqual(recipients, [
                {user_id:identities.first.id, reasons:['affected_worker'], channel_decision:'Required', status:'Delivered'},
                ...(mode === 'overdue' ? [{user_id:identities.second.id, reasons:['configured_escalation_owner'],
                    channel_decision:'Required', status:'Delivered'}] : []),
            ]);
            const history = await request(base+'/history?'+new URLSearchParams({employeeId:fx.workerId,periodId:fx.periodId}));
            assert.equal(history.status, 200, JSON.stringify(history.body));
            assert.equal(history.body.receipts[0].actorId, null);
            const inbox = await request('/api/v1/work-approvals/inbox', {identity:identities.first});
            const notice = inbox.body.notifications.find(item => item.eventId === event.id);
            assert.ok(notice);
            assert.equal((await request('/api/v1/work-approvals/inbox/'+notice.id+'/read', {method:'POST',
                identity:identities.first,body:{expectedOwnerKey:inbox.body.ownerKey}})).status, 200);
            assert.equal((await request(base+'/history?'+new URLSearchParams({employeeId:fx.workerId,periodId:fx.periodId}), {
                scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}})).status, 403);
            const seen = (await previewPeriodNotice(request, fx)).body.preview;
            assert.equal(seen.existingEvent, event.id);
            const manual = await evaluatePeriodNotice(request, fx, seen);
            assert.equal(manual.status, 201);
            assert.equal(manual.body.receipt.outcome.disposition, 'Existing');
            assert.equal((await table(pool, 'work_period_notice_events')).length, 2);
            assert.deepEqual(await sourceState(), before);
        };
        if (mode === 'due') await withCommercialApi(options, race);
        else await race();
    });
})));
console.log('Running submission schedulers verified due and overdue delivery, older manual history, recipient loss and retry, replica and manual deduplication, scope, acknowledgements and source neutrality.');

console.log('Work-period notice PostgreSQL fresh/063 upgrade/replay, real UTC due/overdue, protected atomic recipient failure/recovery/concurrency/dedup, source neutrality, owned canonical inbox/read and accepted pending-stage suppression passed.');
