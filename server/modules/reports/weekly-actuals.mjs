// The report query has already applied employee scope and the UTC week cutoff.
// A zero value alone cannot distinguish an approved zero from an absent week.
export function weeklyCoverage(rows, expectedWeeklyHours) {
  let measured = 0;
  let total = 0;
  for (const row of rows) {
    if (!row.latest_approved_week || !(expectedWeeklyHours > 0)) continue;
    total += Number(row.actual_utilization);
    measured++;
  }
  return {
    eligible: rows.length,
    measured,
    average: measured ? Number((total / measured).toFixed(1)) : null,
  };
}

export async function dashboardWeeklyActuals(permissions, readReport) {
  const required = ['dashboard.view', 'reports.view_utilization', 'employees.view', 'timesheets.submit'];
  if (!required.every(key => permissions.includes(key))) return null;
  const {rows, sourceDate, expectedWeeklyHours} = await readReport();
  const regions = new Map();
  for (const row of rows) {
    // Mapped directors can include the primary director. Count once per region.
    for (const id of new Set([row.primary_country_director_id, ...row.mapped_country_director_ids])) {
      if (!id) continue;
      if (!regions.has(id)) regions.set(id, []);
      regions.get(id).push(row);
    }
  }
  return {
    sourceDate, expectedWeeklyHours,
    overall: weeklyCoverage(rows, expectedWeeklyHours),
    regions: Array.from(regions, ([id, members]) => ({id, ...weeklyCoverage(members, expectedWeeklyHours)})),
  };
}
