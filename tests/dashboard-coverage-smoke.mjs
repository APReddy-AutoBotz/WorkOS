import assert from 'node:assert/strict';
import {test} from 'node:test';
import {dashboardWeeklyActuals, weeklyCoverage} from '../server/modules/reports/weekly-actuals.mjs';
import {readDashboardStaffing} from '../server/modules/reports/dashboard-staffing.mjs';
import {normalizeDashboardReport} from '../src/services/apiClient.ts';

const rights = ['dashboard.view', 'reports.view_utilization', 'employees.view', 'timesheets.submit'];
const approved = {
  primary_country_director_id: 'north', mapped_country_director_ids: ['north', 'west'],
  latest_approved_week: '2026-11-15', actual_utilization: '80.0', planned_utilization: null,
};
const absent = {...approved, mapped_country_director_ids: [], latest_approved_week: null, actual_utilization: '0'};
const zero = {...absent, latest_approved_week: '2026-11-15'};
const report = {sourceDate: '2026-11-17', expectedWeeklyHours: 40, rows: [approved, absent]};

test('32 billable hours at 40 weekly hours with missing or approved zero hours', () => {
  assert.deepEqual(weeklyCoverage(report.rows, 40), {average: 80, measured: 1, eligible: 2});
  assert.deepEqual(weeklyCoverage([approved, zero], 40), {average: 40, measured: 2, eligible: 2});
  assert.deepEqual(weeklyCoverage([zero], 40), {average: 0, measured: 1, eligible: 1});
  assert.deepEqual(weeklyCoverage([absent, absent], 40), {average: null, measured: 0, eligible: 2});
  assert.deepEqual(weeklyCoverage(report.rows, 0), {average: null, measured: 0, eligible: 2});
  assert.deepEqual(weeklyCoverage([], 40), {average: null, measured: 0, eligible: 0});
});

test('overlapping regions count each person once and retain actuals when a plan is hidden', async () => {
  const result = await dashboardWeeklyActuals(rights, async () => report);
  assert.deepEqual(result, {
    sourceDate: report.sourceDate, expectedWeeklyHours: 40,
    overall: {average: 80, measured: 1, eligible: 2},
    regions: [
      {id: 'north', average: 80, measured: 1, eligible: 2},
      {id: 'west', average: 80, measured: 1, eligible: 1},
    ],
  });
});

test('insufficient permissions skip the read and report failures propagate', async () => {
  for (const key of rights) {
    assert.equal(await dashboardWeeklyActuals(rights.filter(p => p !== key), () => assert.fail('unauthorized read')), null);
  }
  await assert.rejects(dashboardWeeklyActuals(rights, async () => {throw Error('unavailable');}), /unavailable/);
});

test('invalid responses cannot render fabricated totals or inconsistent coverage', async () => {
  const weeklyActuals = await dashboardWeeklyActuals(rights, async () => report);
  const snapshot = {
    generatedAt: '2026-11-17T00:00:00.000Z', weeklyActuals,
    workforce: {active_people: 2, utilization_eligible_fte: 2, governance_users: 0},
    projectStaffingRisks: 0, pendingTimesheets: 0, dataQuality: {score: 100, issueCount: 0},
  };
  assert.deepEqual(normalizeDashboardReport(snapshot).weeklyActuals, weeklyActuals);
  assert.equal(normalizeDashboardReport({...snapshot, weeklyActuals: null}).weeklyActuals, null);
  assert.equal(normalizeDashboardReport(snapshot).staffing, null);
  const staffing = {sourceDate: report.sourceDate, unassignedCount: 1, projects: [{id: 'p1', name: 'Synthetic'}]};
  assert.deepEqual(normalizeDashboardReport({...snapshot, staffing}).staffing, staffing);
  for (const patch of [{unassignedCount: 0}, {unassignedCount: 2}, {sourceDate: 'yesterday'},
    {unassignedCount: 2, projects: [...staffing.projects, ...staffing.projects]}]) {
    assert.throws(() => normalizeDashboardReport({...snapshot, staffing: {...staffing, ...patch}}));
  }
  assert.throws(() => normalizeDashboardReport({}));
  for (const patch of [{measured: 3}, {average: null}, {measured: 0}, {eligible: -1}]) {
    assert.throws(() => normalizeDashboardReport({...snapshot, weeklyActuals: {
      ...weeklyActuals, overall: {...weeklyActuals.overall, ...patch},
    }}));
  }
});

test('staffing details require both directory permissions and dashboard access before querying', async () => {
  const grants = ['dashboard.view', 'projects.view', 'allocations.view', 'timesheets.submit'];
  for (const missing of grants) {
    const user = {permissions: grants.filter(permission => permission !== missing)};
    const unexpected = () => assert.fail('no staffing read without ' + missing);
    assert.equal(await readDashboardStaffing({query: unexpected}, {user}, unexpected), null);
  }
});
