import assert from 'node:assert/strict';

export async function verifyDashboardStaffing({pool, page, request, browserUrl, otherScope, projectId, employeeId}) {
  const path = '/api/reports/dashboard';
  const read = async options => {
    const {body, response} = await request(path, options);
    assert.equal(response.status, 200);
    return body.staffing;
  };
  const before = await read();
  assert.equal(before.unassignedCount, 0, 'the imported assignment is current');
  const day = before.sourceDate;
  await pool.query(`
    insert into projects (id, project_code, name, client, manager_id, manager_name, project_type,
      billable, start_date, end_date, status, country, organization_id, legal_entity_id)
    select 'synthetic-gap-' || n, 'SYN-GAP-' || n, 'Synthetic gap ' || n, client,
      manager_id, manager_name, project_type, false,
      $2::date + case n when 1 then 0 when 5 then 1 else -7 end,
      $2::date + case n when 1 then 0 when 6 then -1 else 7 end,
      case n when 7 then 'On Hold' when 8 then 'Proposed' else 'Active' end,
      country, organization_id, legal_entity_id
    from projects cross join generate_series(1,9) n where id = $1
  `, [projectId, day]);
  await pool.query(`
    insert into project_allocations (id, employee_id, project_id, percentage, start_date,
      end_date, billable, status, organization_id, legal_entity_id)
    select 'assignment-' || p.id, $1, p.id, 10,
      $2::date + starts, $2::date + ends, false, state, p.organization_id, p.legal_entity_id
    from (values (2,1,3,'Active'), (3,-2,-1,'Active'), (4,-1,1,'Completed'), (9,0,0,'Active'))
      as slots(n, starts, ends, state)
    join projects p on p.id = 'synthetic-gap-' || slots.n
  `, [employeeId, day]);

  const projects = [1,2,3].map(n => ({id: 'synthetic-gap-' + n, name: 'Synthetic gap ' + n}));
  assert.deepEqual(await read(), {sourceDate: day, unassignedCount: 4, projects});
  assert.deepEqual(await read(otherScope), {sourceDate: day, unassignedCount: 0, projects: []});
  const region = page.getByRole('region', {name: 'Staffing gaps'});
  // The only eligible employee has 60% on the imported project and a 10%
  // assignment covering the report date only. The browser may disagree on today.
  const totals = page.getByRole('region', {name: 'Portfolio totals'});
  const portfolio = page.getByRole('region', {name: 'Portfolio review'});
  const checkPlan = async () => {
    assert.equal(await totals.getByText('70.0%', {exact:true}).count(), 1, 'planned load follows the report date');
    const link = portfolio.getByRole('link', {name:'Projects 2', exact:true});
    assert.equal(await link.count(), 1, 'regional projects use the same inclusive assignment bounds');
    assert.equal(await link.getAttribute('href'), '/projects?countryDirectorId=director-journey');
  };
  for (const offset of [-45, 45]) {
    const device = new Date(day + 'T12:00:00Z');
    device.setUTCDate(device.getUTCDate() + offset);
    await page.clock.setFixedTime(device);
    await page.goto(browserUrl + '/');
    await region.getByText('Showing 3 of 4 in your portfolio', {exact:true}).waitFor();
    assert.equal(await page.evaluate(() => new Date().toISOString()), device.toISOString());
    await checkPlan();
  }
  assert.deepEqual(await region.getByRole('link').allTextContents(), projects.map(project => project.name));
  for (const project of projects) {
    const link = region.getByRole('link', {name:project.name, exact:true});
    assert.equal(await link.getAttribute('href'), '/projects/' + project.id);
  }
  await page.getByRole('button', {name:'Synthetic journey director', exact:true}).click();
  assert.equal(await region.getByRole('link').count(), 3, 'regional controls leave the portfolio summary unchanged');
  await page.setViewportSize({width:320, height:844});
  assert(await region.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
  // Simulate older report shapes while the device is still 45 days ahead.
  // A usable planning date must never recreate an unavailable staffing sample.
  for (const keepWeekly of [true, false]) {
    // StrictMode can repeat the mount read. Keep one server shape for the
    // entire visit, including whichever response the dashboard accepts last.
    let served = 0;
    const olderReport = async route => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      const snapshot = await response.json();
      assert.equal(snapshot.staffing.sourceDate, day);
      delete snapshot.staffing;
      if (keepWeekly) snapshot.generatedAt = '2000-01-01T00:00:00Z';
      else delete snapshot.weeklyActuals;
      served++;
      await route.fulfill({response, json:snapshot});
    };
    await page.route('**' + path, olderReport);
    try {
      await page.goto(browserUrl + '/');
      await region.getByText('Staffing details are unavailable for this view.', {exact:true}).waitFor();
      assert.ok(served > 0, 'served an older dashboard report');
      assert.equal(await region.getByRole('link').count(), 0);
      await checkPlan();
    } finally {
      await page.unroute('**' + path, olderReport);
    }
  }
  await page.clock.setSystemTime(new Date());
  await page.goto(browserUrl + '/');
  await region.getByText('Showing 3 of 4 in your portfolio', {exact:true}).waitFor();
  // The same session must lose the sample immediately after a permission change.
  const disable = await pool.query(`update role_permissions set enabled=false
    where role_name='Admin' and permission_key='allocations.view' and enabled`);
  assert.equal(disable.rowCount, 1);
  try {
    assert.equal(await read(), null);
    await page.getByRole('button', {name:'Refresh Dashboard'}).click();
    await region.getByText('Staffing details are unavailable for this view.', {exact:true}).waitFor();
    assert.equal(await region.getByRole('link').count(), 0);
  } finally {
    await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='allocations.view'");
  }
  console.log('Dashboard staffing passed early and late device clocks, older snapshots, dated assignments, project states, legal scope, revoked permission, bounded samples and narrow links.');
}
