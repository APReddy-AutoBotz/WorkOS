import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {lockCommercialLifecycle} from '../../server/modules/commercial-drafting/project-mutation.mjs';
import {readClosureWorkforceDependencies} from '../../server/modules/commercial-drafting/closure-workforce.mjs';
import {commercialFixture as scope} from './commercial-drafting-test.mjs';
import {waitForAdvisoryWaiter} from './lifecycle-lock-test.mjs';
import {workAllocation,workImport,workImportRow,workInput} from './work-assignment-test.mjs';

export async function verifyClosureWorkforceAdmission({pool,request,today,projectId}) {
  const preflightPath='/lifecycle/Project/'+projectId+'/preflight';
  const expectedAssignment=['openAssignments'];
  const expectedSubmitted=['openAssignments','draftSubmittedWork','pendingTimesheetApprovals'];
  const httpBlockers=async()=>{
    const result=await request(preflightPath);
    assert.equal(result.status,200,JSON.stringify(result.body));
    return result.body.workforceBlockers;
  };
  const transactionBlockers=async client=>Object.entries(await readClosureWorkforceDependencies(client,scope,[projectId]))
    .filter(([,blocked])=>blocked).map(([name])=>name);
  const post=(path,body,options={})=>request(path,{method:'POST',body,...options});
  const allocate=body=>post('/api/allocations',workAllocation(projectId,today,body));
  const submit=(worker,status='Submitted')=>post('/api/timesheets',workInput(projectId,today,{employee_id:worker,status}));
  const seedWorker=worker=>pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,
    status,organization_id,legal_entity_id) values($1,$1,'Synthetic closure worker',$2,'Analyst','Delivery','US',
    'director-commercial','Active',$3,$4)`,[worker,worker+'@example.test',scope.organizationId,scope.legalEntityId]);
  const assertStatus=(result,status=200)=>{
    assert.equal(result.status,status,JSON.stringify(result.body));
    return result.body;
  };
  async function preflightBeforeMutation(mutate,expected) {
    const closure=await pool.connect();
    let writer;
    try {
      await closure.query('begin');
      await lockCommercialLifecycle(closure,scope);
      writer=mutate();
      await waitForAdvisoryWaiter(pool,closure.processID);
      assert.deepEqual(await transactionBlockers(closure),expected);
      await closure.query('commit');
      return await writer;
    } finally {
      await closure.query('rollback');
      closure.release();
      await Promise.allSettled([writer]);
    }
  }

  assert.deepEqual(await httpBlockers(),[]);
  const ordinaryWorker='synthetic-closure-ordinary-worker';
  await seedWorker(ordinaryWorker);
  const allocationKey='synthetic-closure-admission-allocation';
  await pool.query(`create function hold_assignment_admission_for_test() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock(hashtextextended('synthetic-closure-assignment-hold',0)); return new; end $$;
    create trigger hold_assignment_admission_for_test after insert on project_allocations
    for each row when (new.id='synthetic-closure-admission-allocation')
    execute function hold_assignment_admission_for_test()`);
  const latch=await pool.connect();
  let writer, preflight;
  try {
    await latch.query('begin');
    await latch.query("select pg_advisory_xact_lock(hashtextextended('synthetic-closure-assignment-hold',0))");
    writer=allocate({id:allocationKey,employee_id:ordinaryWorker});
    const writerPid=await waitForAdvisoryWaiter(pool,latch.processID);
    preflight=httpBlockers();
    await waitForAdvisoryWaiter(pool,writerPid);
    await latch.query('commit');
    assert.equal(assertStatus(await writer).id,allocationKey);
    assert.deepEqual(await preflight,expectedAssignment);
  } finally {
    await latch.query('rollback');
    latch.release();
    await Promise.allSettled([writer,preflight]);
    await pool.query('drop trigger hold_assignment_admission_for_test on project_allocations; drop function hold_assignment_admission_for_test()');
  }

  const sheet=assertStatus(await preflightBeforeMutation(()=>submit(ordinaryWorker,'Draft'),expectedAssignment));
  assert.deepEqual(await httpBlockers(),['openAssignments','draftSubmittedWork']);
  assert.equal(assertStatus(await submit(ordinaryWorker)).id,sheet.id);
  assert.deepEqual(await httpBlockers(),expectedSubmitted);
  assertStatus(await preflightBeforeMutation(()=>request('/api/timesheets/'+sheet.id+'/status',{
    method:'PATCH',body:{status:'Approved'},
  }),expectedSubmitted));
  assert.deepEqual(await httpBlockers(),expectedAssignment);

  for(const [index,versioned] of [false,true].entries()) {
    const worker='synthetic-closure-import-worker-'+index;
    await seedWorker(worker);
    assertStatus(await allocate({employee_id:worker}));
    const row=workImportRow(projectId,today,{employeeId:worker});
    const body=versioned?workImport(row):{fileName:'synthetic-closure-import.csv',rows:[row]};
    const headers=versioned?{'Idempotency-Key':randomUUID()}:{};
    const result=assertStatus(await preflightBeforeMutation(()=>post(
      (versioned?'/api/v1':'/api')+'/imports/timesheets/apply',body,{headers}),expectedAssignment));
    assert.equal(result.status,'Success',JSON.stringify(result));
    assert.deepEqual(await httpBlockers(),expectedSubmitted);
    const {rows:[approval]}=await pool.query(`select ar.id from approval_records ar join timesheets t on ar.entity_id=t.id::text
      and ar.entity_type='Timesheet' where t.organization_id=$1 and t.legal_entity_id=$2 and t.employee_id=$3`,
    [scope.organizationId,scope.legalEntityId,worker]);
    assertStatus(await preflightBeforeMutation(()=>request('/api/approvals/'+approval.id+'/status',{
      method:'PATCH',body:{status:'Approved'},
    }),expectedSubmitted));
    assert.deepEqual(await httpBlockers(),expectedAssignment);
  }
}
