import assert from 'node:assert/strict';
import {commercialFixture, withCommercialApi} from './commercial-drafting-test.mjs';

export async function checkLegacyLeaveDates(pool, databaseUrl, identities, request) {
  const employeeId = commercialFixture.ownerId;
  const employee = {identity: identities.reader};
  const startsOn = '2035-01-01', endsOn = '2035-01-07';
  const path = '/api/v1/leave-calendar/workers/' + employeeId + '/period?' + new URLSearchParams({startsOn, endsOn});
  const quote = async api => {
    const response = await api(path, employee);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.quote.mode, 'legacy');
    return response.body.quote;
  };
  const saveCalendar = async date => {
    const response = await request('/api/holiday-calendars', {method: 'POST', body: {
      id: 'synthetic-cross-zone-calendar', name: 'Synthetic January calendar', year: 2035,
      holidays: [
        {id: 'synthetic-holiday-a', name: 'First observance', date},
        {id: 'synthetic-holiday-b', name: 'Second observance', date},
      ],
    }});
    assert.equal(response.status, 200, JSON.stringify(response.body));
  };
  const submit = token => request('/api/leave/requests', {method: 'POST', ...employee, body: {
    employee_id: employeeId, leave_type_id: 'leave-type-unpaid', start_date: startsOn, end_date: endsOn,
    expected_calendar_token: token, reason: 'Synthetic cross-zone leave',
  }});
  const assertDates = row => assert.deepEqual([row.start_date, row.end_date], [startsOn, endsOn]);

  await saveCalendar('2035-01-03');
  // Both API instances read the same database. The caller runs in Pacific/Kiritimati.
  await withCommercialApi({databaseUrl, identities, timeZone: 'UTC'}, async peer => {
    const first = await quote(peer.request);
    assert.equal(first.totalDaysExact, '4', 'two observances on one weekday count once');
    assert.deepEqual(await quote(request), first);
    await saveCalendar('2035-01-04');
    const next = await quote(peer.request);
    assert.equal(next.totalDaysExact, first.totalDaysExact);
    assert.notEqual(next.sourceToken, first.sourceToken, 'a moved holiday changes the quote even at the same total');
    const refused = await submit(first.sourceToken);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'CALENDAR_LEAVE_CHANGED');
    const created = await submit(next.sourceToken);
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assertDates(created.body);
    assert.equal(Number(created.body.total_days), 4);
    const id = created.body.id;
    const edited = await request('/api/leave/requests/' + id, {method: 'PATCH', ...employee, body: {
      leave_type_id: 'leave-type-unpaid', start_date: startsOn, end_date: endsOn,
      expected_calendar_token: next.sourceToken, reason: 'Synthetic corrected leave reason',
    }});
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assertDates(edited.body);
    const approval = await request('/api/leave/requests/' + id + '/status', {
      method: 'PATCH', body: {status: 'Approved', comments: 'Synthetic reviewed dates'},
    });
    assert.equal(approval.status, 200, JSON.stringify(approval.body));
    assertDates(approval.body);
    const cancellation = await request('/api/leave/requests/' + id + '/cancel', {
      method: 'PATCH', ...employee, body: {comments: 'Synthetic dated cancellation'},
    });
    assert.equal(cancellation.status, 200, JSON.stringify(cancellation.body));
    assertDates(cancellation.body);
    const {rows: [stored]} = await pool.query(
      'select start_date::text, end_date::text, status from leave_requests where id = $1', [id]);
    assertDates(stored);
    assert.equal(stored.status, 'Cancelled');
    const {rows: history} = await pool.query(`select action, user_id, active_role, source, created_at,
        operation_id, organization_id, legal_entity_id, old_value, new_value from audit_logs
      where module = 'Leave' and entity_type = 'LeaveRequest' and entity_id = $1 order by created_at, id`, [id]);
    assert.deepEqual(history.map(row => row.action), ['Submit Leave', 'Update Leave', 'Approved Leave', 'Cancelled Leave']);
    const actors = [identities.reader, identities.reader, identities.manager, identities.reader];
    const responses = [created, edited, approval, cancellation];
    for (const [index, row] of history.entries()) {
      assert.deepEqual([row.user_id, row.active_role, row.source], [actors[index].id, actors[index].role, 'Web']);
      assert.deepEqual([row.organization_id, row.legal_entity_id], [commercialFixture.organizationId, commercialFixture.legalEntityId]);
      assert.ok(row.created_at && row.operation_id);
      assert.equal(row.operation_id, responses[index].response.headers.get('x-operation-id'));
      if (index === 0) assert.equal(row.old_value, null);
      else {
        assertDates(row.old_value);
        assert.equal(row.old_value.status, responses[index - 1].body.status);
        assert.equal(row.old_value.reason, responses[index - 1].body.reason);
      }
      assertDates(row.new_value);
      assert.equal(row.new_value.status, responses[index].body.status);
      assert.equal(row.new_value.reason, responses[index].body.reason);
    }
  });
}
