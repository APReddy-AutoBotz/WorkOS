import {randomUUID} from 'node:crypto';
import {startPeriodicWorker} from '../../runtime-lifecycle.mjs';
import {emitScheduledPeriodNotice} from './work-period-notice-service.mjs';

const pageSize = 50;
const activeSetting = 'WORKOS_WORK_PERIOD_NOTICE_AUTOMATION_FROM';

function validStart(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return false;
    const utc = new Date(date + 'T00:00:00Z');
    return Number.isFinite(+utc) && utc.toISOString().slice(0, 10) === date && date >= '0001-01-01';
}

async function evaluateCandidate(pool, row, options) {
    const c = await pool.connect();
    const suffix = row.organization_id + ':' + row.legal_entity_id;
    const locks = [];
    let begun = false;
    let discard = false;
    const operationId = randomUUID();
    try {
        for (const key of ['work-approval-scope:' + suffix, 'commercial-lifecycle:' + suffix]) {
            const {rows:[result]} = await c.query('select pg_try_advisory_lock(hashtextextended($1,0)) acquired', [key]);
            if (!result.acquired) return;
            locks.push(key);
        }
        await c.query('begin isolation level repeatable read');
        begun = true;
        await emitScheduledPeriodNotice(c, {
            organizationScope: {organizationId: row.organization_id, legalEntityId: row.legal_entity_id},
            user: {sub: null, activeRole: 'System'}, operationId, correlationId: operationId,
        }, row.employee_id, row.period_id, options);
        await c.query('commit');
        begun = false;
    } catch (error) {
        if (begun) await c.query('rollback').catch(() => { discard = true; });
        const code = /^(PERIOD_NOTICE_[A-Z_]+|WORK_APPROVAL_RELATIONSHIP_UNAVAILABLE|[A-Z0-9]{5})$/.test(error?.code ?? '')
            ? error.code : 'UNAVAILABLE';
        console.error(JSON.stringify({event: 'work-period-notice-scheduling-unavailable', code, operationId,
            organizationId: row.organization_id, legalEntityId: row.legal_entity_id,
            periodId: row.period_id, employeeId: row.employee_id}));
    } finally {
        if (!discard) for (const lock of locks.reverse()) {
            try {
                const {rows:[result]} = await c.query('select pg_advisory_unlock(hashtextextended($1,0)) released', [lock]);
                if (!result.released) discard = true;
            } catch {
                discard = true;
            }
        }
        c.release(discard);
    }
}

export async function processScheduledPeriodNotices(pool, options, from, cursor = null) {
    if (!validStart(from)) return null;
    const {rows} = await pool.query(`
        select p.organization_id,p.legal_entity_id,p.id period_id,e.id employee_id
        from reporting_periods p
        join lateral (
            select definition from work_period_notice_policies n
            where (n.organization_id,n.legal_entity_id)=(p.organization_id,p.legal_entity_id)
            and n.effective_from<=p.starts_on order by n.sequence desc limit 1
        ) policy on true
        cross join lateral jsonb_array_elements_text(policy.definition->'workerIds') selected(employee_id)
        join employees e on (e.organization_id,e.legal_entity_id,e.id)=(p.organization_id,p.legal_entity_id,selected.employee_id)
        where p.frequency='Weekly' and p.status='Open' and e.status='Active'
        and p.starts_on between $1::date and (clock_timestamp() at time zone 'UTC')::date
        and ($3::text is null or (p.organization_id,p.legal_entity_id,p.id,e.id)>($3,$4,$5,$6))
        and not exists (
            select 1 from work_period_notice_events n
            where (n.organization_id,n.legal_entity_id,n.period_id,n.employee_id)=(p.organization_id,p.legal_entity_id,p.id,e.id)
            and n.event_key='work_period.submission_overdue'
        )
        order by p.organization_id,p.legal_entity_id,p.id,e.id limit $2`,
        [from, pageSize, ...(cursor ?? [null, null, null, null])]);
    for (const row of rows) await evaluateCandidate(pool, row, options);
    const last = rows.at(-1);
    return rows.length < pageSize ? null : [last.organization_id, last.legal_entity_id, last.period_id, last.employee_id];
}

export function startWorkPeriodNoticeWorker(pool, server, options, from = process.env[activeSetting]) {
    if (!pool || !from) return () => {};
    if (!validStart(from)) {
        console.error('Work-period notice scheduling requires a valid UTC date in ' + activeSetting + '.');
        return () => {};
    }
    let cursor = null;
    const stop = startPeriodicWorker(async () => {
        try {
            cursor = await processScheduledPeriodNotices(pool, options, from, cursor);
        } catch {
            console.error('Work-period notice scheduling page could not be read.');
        }
    });
    server.once('close', stop);
    return stop;
}
