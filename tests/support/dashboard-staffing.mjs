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
  await page.goto(browserUrl + '/');
  const region = page.getByRole('region', {name: 'Staffing gaps'});
  await region.getByText('Showing 3 of 4 in your portfolio', {exact:true}).waitFor();
  assert.deepEqual(await region.getByRole('link').allTextContents(), projects.map(project => project.name));
  for (const project of projects) {
    const link = region.getByRole('link', {name:project.name, exact:true});
    assert.equal(await link.getAttribute('href'), '/projects/' + project.id);
  }
  await page.getByRole('button', {name:'Synthetic journey director', exact:true}).click();
  assert.equal(await region.getByRole('link').count(), 3, 'regional controls leave the portfolio summary unchanged');
  await page.setViewportSize({width:320, height:844});
  assert(await region.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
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
  console.log('Dashboard staffing passed dated assignments, project states, legal scope, revoked permission, bounded samples and narrow links.');
}
