import {z} from 'zod';
import {
  OWN_WORK_ACTIONS_VERSION, OWN_WORK_CORRECTIONS_PAGE_SIZE, currentFridayWorkWeek, isFridayWorkWeek,
} from '../../../shared/own-work-actions.mjs';
import {resolveActualOwnWorker} from './actual-work-service.mjs';

const query = z.object({
  before: z.string().refine(isFridayWorkWeek).optional(),
  expectedOwnerKey: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict().refine(value => !value.before || Boolean(value.expectedOwnerKey));

export const createOwnWorkActionsHandler = ({pool, buildEmployeeScopeWhere, logError}) => async (req, res) => {
  const input = query.safeParse(req.query);
  if (!input.success) return res.status(400).json({error: 'Choose a valid work action cursor.', code: 'OWN_WORK_ACTIONS_INVALID'});

  let client;
  try {
    client = await pool.connect();
    await client.query('begin isolation level repeatable read read only');
    const {id, ownerKey} = await resolveActualOwnWorker(client, req, buildEmployeeScopeWhere, input.data.expectedOwnerKey);
    const {organizationId, legalEntityId} = req.organizationScope;
    const {rows: [{today}]} = await client.query("select to_char((now() at time zone 'UTC')::date, 'YYYY-MM-DD') today");
    const weekEnding = currentFridayWorkWeek(today);
    const keys = [id, organizationId, legalEntityId, weekEnding];
    const {rows: [current]} = await client.query(`select status, trim_scale(total_hours)::text as "totalHours"
      from timesheets where employee_id=$1 and organization_id=$2 and legal_entity_id=$3 and week_ending=$4::date`, keys);
    const rejectedScope = `employee_id=$1 and organization_id=$2 and legal_entity_id=$3
      and week_ending <= $4::date and extract(dow from week_ending)=5 and status='Rejected'`;
    const {rows: [{correctionCount}]} = await client.query(`select count(*)::int "correctionCount"
      from timesheets where ${rejectedScope}`, keys);
    const {rows} = await client.query(`select to_char(week_ending, 'YYYY-MM-DD') "weekEnding", rejection_reason reason
      from timesheets where ${rejectedScope} and ($5::date is null or week_ending < $5::date)
      order by week_ending desc limit $6`, [...keys, input.data.before ?? null, OWN_WORK_CORRECTIONS_PAGE_SIZE + 1]);
    const corrections = rows.slice(0, OWN_WORK_CORRECTIONS_PAGE_SIZE);
    const nextBefore = rows.length > corrections.length ? corrections.at(-1).weekEnding : null;
    await client.query('commit');
    res.set('Cache-Control', 'no-store').json({contractVersion: OWN_WORK_ACTIONS_VERSION, organizationId, legalEntityId,
      ownerKey, today, weekEnding, current: current ?? null, correctionCount, corrections, nextBefore});
  } catch (error) {
    await client?.query('rollback').catch(() => {});
    if (error.statusCode) return res.status(error.statusCode).json({error: error.message, code: error.code});
    logError(error);
    res.status(503).json({error: 'Your timesheet actions are unavailable. Reload for the current account and scope.', code: 'OWN_WORK_ACTIONS_UNAVAILABLE'});
  } finally {
    client?.release();
  }
};
