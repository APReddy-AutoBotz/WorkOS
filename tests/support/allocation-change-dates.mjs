import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {commercialFixture as f, withCommercialApi} from './commercial-drafting-test.mjs';

export async function verifyAllocationChangeDates({pool, databaseUrl, identities, dates}) {
  const [first, second, third, fourth, fifth, sixth] = dates;
  const id = 'synthetic-allocation-date-history';
  await pool.query("insert into system_settings(key,value) values('blockOverAllocation','true') on conflict(key) do update set value=excluded.value");
  const storedDates = async assignmentId => (await pool.query(
    'select start_date::text,end_date::text from project_allocations where id=$1', [assignmentId]
  )).rows[0];
  const datesOf = row => row && [row.start_date, row.end_date];
  await withCommercialApi({databaseUrl, identities, timeZone: 'Asia/Kolkata'}, async ({request}) => {
    const web = (assignmentId, start, end, percentage) => request('/api/allocations', {method:'POST', body:{
      id:assignmentId, employee_id:f.ownerId, project_id:f.projectId, percentage, start_date:start, end_date:end,
      billable:false, status:'Active', role_on_project:'Synthetic planner'
    }});
    const csvRow = (assignmentId, startDate, endDate, percentage) => ({
      id:assignmentId, employeeId:f.ownerId, projectId:f.projectId, percentage, startDate, endDate, billable:false,
    });
    const csv = (rows, {versioned = true, dryRun = false, key = randomUUID()} = {}) => request(
      versioned ? '/api/v1/imports/allocations/apply' : '/api/imports/allocations/apply',
      {method:'POST', headers:versioned ? {'Idempotency-Key':key} : {}, body:{
        fileName:'synthetic-allocation-dates.csv', rows, ...(versioned ? {schemaVersion:'allocation-control/1', dryRun} : {})
      }}
    );
    async function verifyHistory(result, action, before, after, assignmentId = id) {
      const {rows:[event]} = await pool.query(`
        select old_value,new_value,source,active_role,user_id,organization_id,legal_entity_id
        from audit_logs where entity_type='Allocation' and entity_id=$1 and action=$2 and operation_id=$3`,
      [assignmentId, action, result.response.headers.get('x-operation-id')]);
      assert.ok(event, action + ' must have an audit event for its operation');
      const imported = action.startsWith('Import');
      assert.deepEqual([event.user_id,event.active_role,event.organization_id,event.legal_entity_id,event.source],
        [identities.manager.id,'Admin',f.organizationId,f.legalEntityId,imported ? 'Allocation Control CSV' : 'Web']);
      assert.deepEqual(datesOf(event.old_value), before, action + ' previous dates');
      assert.deepEqual(datesOf(event.new_value), after, action + ' committed dates');
      assert.deepEqual(datesOf(await storedDates(assignmentId)), after);
      if (!imported) {
        const {rows:[receipt]} = await pool.query(`
          select comments::jsonb evidence from approval_records
          where entity_type='AllocationChange' and subject_employee_id=$1 and comments::jsonb->>'allocationId'=$2
          order by decided_at desc limit 1`, [f.ownerId,assignmentId]);
        assert.deepEqual(datesOf(receipt.evidence.previous), before, action + ' approval predecessor');
        assert.deepEqual(datesOf(receipt.evidence.allocation), after, action + ' approval result');
      }
    }
    const created = await web(id, first, first, 80);
    assert.equal(created.status, 200, JSON.stringify(created.body));
    await verifyHistory(created, 'Create Allocation', null, [first,first]);

    // Moving an 80% assignment off its final day frees that day for a 70% assignment.
    const replacementId = 'synthetic-allocation-date-replacement';
    const moved = [csvRow(id,second,second,80), csvRow(replacementId,first,first,70)];
    const preview = await csv(moved, {dryRun:true});
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.deepEqual([preview.body.validRows,preview.body.errors], [2,[]], 'both rows fit on their actual days');
    assert.deepEqual(datesOf(await storedDates(id)), [first,first]);
    assert.equal(await storedDates(replacementId), undefined);
    const key = randomUUID();
    const applied = await csv(moved, {key});
    assert.equal(applied.status, 200, JSON.stringify(applied.body));
    assert.deepEqual([applied.body.validRows,applied.body.errors], [2,[]]);
    await verifyHistory(applied, 'Import Update Allocation', [first,first], [second,second]);
    await verifyHistory(applied, 'Import Create Allocation', null, [first,first], replacementId);
    assert.deepEqual((await csv(moved, {key})).body, applied.body);

    // An update to the second day cannot free capacity on the preceding, already occupied day.
    const extraId = 'synthetic-allocation-date-over-limit';
    const overLimit = [csvRow(id,third,third,80), csvRow(extraId,first,first,40)];
    const deniedPreview = await csv(overLimit, {dryRun:true});
    const partial = await csv(overLimit);
    assert.equal(deniedPreview.body.validRows, 1, JSON.stringify(deniedPreview.body));
    assert.match(deniedPreview.body.errors[0].message, /exceed 100%/);
    assert.deepEqual(partial.body.errors, deniedPreview.body.errors);
    assert.equal(partial.body.validRows, 1);
    assert.equal(await storedDates(extraId), undefined);

    const imported = await csv([csvRow(id,third,fourth,45)], {versioned:false});
    assert.equal(imported.body.validRows, 1, JSON.stringify(imported.body));
    await verifyHistory(imported, 'Import Update Allocation', [third,third], [third,fourth]);
    const edited = await web(id, fourth, fifth, 40);
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    await verifyHistory(edited, 'Update Allocation', [third,fourth], [fourth,fifth]);
    const path = '/api/v1/assignment-versions/assignments/' + id;
    const {body:{current}} = await request(path);
    const {role,quantityUnit,quantityExact,billable,status,comment} = current.snapshot;
    const versioned = await request(path + '/versions', {method:'POST', body:{
      expectedRevision:current.revision, expectedLatestId:current.versionId, reason:'Synthetic dated amendment',
      definition:{role,quantityUnit,quantityExact,billable,status,comment,startsOn:fifth,endsOn:sixth}
    }});
    assert.equal(versioned.status, 201, JSON.stringify(versioned.body));
    await verifyHistory(versioned, 'Update Allocation', [fourth,fifth], [fifth,sixth]);
    const ended = await request('/api/allocations/' + id, {method:'DELETE'});
    assert.equal(ended.status, 200, JSON.stringify(ended.body));
    await verifyHistory(ended, 'End Allocation', [fifth,sixth], [fifth,fifth]);
  });
}
