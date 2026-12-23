import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {withImportAuditJourney,journeyFixture} from './support/import-audit-journey.mjs';
import {verifyClientMasterExport} from './support/client-master-export.mjs';
import {verifyCatalogDirectoryExports} from './support/catalog-directory-export.mjs';
import {verifyQualityPages, verifyQualityReview} from './support/data-quality-review.mjs';
import {parseCsv} from './support/csv-output-test.mjs';

await withImportAuditJourney(async ({pool,browserUrl,producerId,producer,reviewer}) => {
  await pool.query(`insert into employees
    (id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
    select 'quality-'||n,'SYNTHETIC-'||n,'Synthetic shared name','quality-'||n||'@example.test',
      'Consultant','Delivery','US','director-journey','Active',$1,$2 from generate_series(1,70) n`,
    [journeyFixture.organizationId,journeyFixture.legalEntityId]);

  const {organizationId,legalEntityId,clientId,clientName,managerId}=journeyFixture;
  const scope=[organizationId,legalEntityId];
  const projectId='quality-work-date-project';
  await pool.query(`insert into projects
    (id,project_code,name,client_id,client,manager_id,manager_name,start_date,end_date,status,organization_id,legal_entity_id)
    values($1,'SYN-QUALITY-WORK-DATE','Synthetic work-date project',$2,$3,$4,'Synthetic journey manager',
      '2023-01-03','2023-01-20','Completed',$5,$6)`,[projectId,clientId,clientName,managerId,...scope]);
  await pool.query(`insert into project_allocations
    (id,employee_id,project_id,percentage,start_date,end_date,status,organization_id,legal_entity_id)
    values('quality-work-date-assignment','quality-1',$1,20,'2023-01-03','2023-01-05','Completed',$2,$3)`,[projectId,...scope]);
  const {rows:[legacy]}=await pool.query(`insert into timesheets
    (employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id)
    values('quality-1','2023-01-08','Approved',6,6,$1,$2) returning id`,scope);
  const validId=randomUUID(), missingAssignmentId=randomUUID(), outsideProjectId=randomUUID(), confirmedHistoricalId=randomUUID();
  await pool.query(`insert into timesheet_entries(id,timesheet_id,project_id,work_type,work_date,hours)
    values($1,$5,$6,'Project Work','2023-01-03',2),($2,$5,$6,'Project Work','2023-01-06',2),
      ($3,$5,$6,'Project Work','2023-01-02',2),($4,$5,$6,'Project Work','2023-01-07',0)`,
    [validId,missingAssignmentId,outsideProjectId,randomUUID(),legacy.id,projectId]);
  const {rows:[retained]}=await pool.query(`insert into timesheets
    (employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id)
    values('quality-2','2023-01-08','Submitted',2,2,$1,$2) returning id`,scope);
  await pool.query(`insert into timesheet_entries(id,timesheet_id,project_id,work_type,work_date,hours)
    values($1,$2,$3,'Project Work','2023-01-02',2)`,[confirmedHistoricalId,retained.id,projectId]);
  await pool.query(`insert into work_submission_evidence
    (id,organization_id,legal_entity_id,timesheet_id,sequence,policy_version,entries,period_references,actor_id,
      active_role,source,correlation_id,operation_id,submission_timing)
    values('quality-retained-work',$1,$2,$3,1,'assignment-work-date/1',$4,'[]',$5,'Admin','Web','quality-work-test','quality-work-test',
      '[{"version":"submission-deadline/1","state":"overdue","lateTreatment":"warn"},{"version":"submission-deadline/1","state":"overdue","lateTreatment":"warn"}]')`,
    [...scope,retained.id,JSON.stringify([{
      entryId:confirmedHistoricalId,projectId,workDate:'2023-01-02',kind:'legacy-neutral',
      assignmentSnapshots:[{workerId:'quality-2',projectId,status:'Active',startsOn:'2023-01-02',endsOn:'2023-01-02'}],
    }]),producerId]);

  const browser = await chromium.launch({headless:true, executablePath:process.env.WORKOS_CHROMIUM_PATH || undefined});
  try {
    const page = await browser.newPage({acceptDownloads:true});
    await page.addInitScript(({token,session,scope}) => {
      sessionStorage.setItem('workos_api_token',token);
      sessionStorage.setItem('workos_session',JSON.stringify(session));
      sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
    },producer);
    const downloads = [];
    page.on('download',download => downloads.push(download));
    const reportPage = number => page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/reports/data-quality' &&
      new URL(response.url()).searchParams.get('page') === String(number));
    const firstResponse = reportPage(1);
    await page.goto(browserUrl+'/reports/data-quality');
    const first = await (await firstResponse).json();
    assert.equal(first.issues.length,200);
    assert.ok(first.issueCount > 200 && first.issueCount <= 400);
    await verifyQualityPages(page,first);
    const lateIssue='Late timesheet submission';
    assert.equal(first.byType[lateIssue],1);
    const lateRows=first.issues.filter(row=>row.issue_type===lateIssue);
    assert.deepEqual(lateRows.map(row=>[row.entity_type,row.entity_id,row.owner]),[['Timesheet',retained.id,'quality-2']]);
    await page.getByRole('row').filter({hasText:'Synthetic shared name (week ending 2023-01-08)'})
      .getByText(lateIssue,{exact:true}).waitFor();
    await verifyQualityReview(page, first);
    assert.equal(downloads.length, 0);
    const [next] = await Promise.all([reportPage(2),page.getByRole('button',{name:'Next page'}).click()]);
    const second = await next.json();
    assert.equal(second.score,first.score);
    assert.deepEqual(second.byType,first.byType);
    assert.equal(second.totalRecords,first.totalRecords);
    assert.equal(second.issueCount,first.issueCount);
    const headers = {Authorization:'Bearer '+producer.token,'X-Organization-Id':journeyFixture.organizationId,
      'X-Legal-Entity-Id':journeyFixture.legalEntityId};
    const reportUrl = browserUrl+'/api/reports/data-quality?page=';
    const filterUrl = (page,type) => reportUrl+page+'&issueType='+encodeURIComponent(type);
    assert.equal((await fetch(reportUrl+'0',{headers})).status,400);
    assert.equal((await fetch(filterUrl(1,'-invalid'),{headers})).status,400);
    assert.equal((await fetch(filterUrl(1,lateIssue)+'&issueType='+encodeURIComponent(lateIssue),{headers})).status,400);
    const beyond = await fetch(reportUrl+'3',{headers});
    assert.equal(beyond.status,200);
    const empty = await beyond.json();
    assert.deepEqual(empty.issues,[]);
    assert.equal(empty.issueCount,first.issueCount);
    const dashboard = await fetch(browserUrl+'/api/reports/dashboard',{headers});
    assert.equal(dashboard.status,200);
    const {dataQuality} = await dashboard.json();
    assert.deepEqual(dataQuality.issues,[]);
    assert.equal(dataQuality.issueCount,first.issueCount);
    assert.deepEqual(dataQuality.byType,first.byType);
    const commandCenter = await fetch(browserUrl+'/api/reports/workforce-command-center',{headers});
    assert.equal(commandCenter.status,200);
    const overview = await commandCenter.json();
    assert.equal(overview.dataConfidenceScore,first.score);
    assert.deepEqual(overview.topRisks.filter(risk => risk.severity === 'Warning').map(risk => risk.riskType),
      first.issues.slice(0,4).map(issue => issue.issue_type));
    assert.equal((await fetch(reportUrl+'2',{headers:{...headers,'X-Legal-Entity-Id':journeyFixture.otherLegalEntityId}})).status,403);
    const otherReport=await fetch(reportUrl+'1',{headers:{...headers,Authorization:'Bearer '+reviewer.token,
      'X-Legal-Entity-Id':journeyFixture.otherLegalEntityId}});
    assert.equal(otherReport.status,200);
    const otherQuality=await otherReport.json();
    assert.deepEqual(otherQuality.issues,[]);
    assert.deepEqual(otherQuality.byType,{});
    const pendingIssue='Submitted work awaiting approval';
    const pendingRows=[...first.issues,...second.issues].filter(row=>row.issue_type===pendingIssue);
    assert.equal(pendingRows.length,1);
    assert.deepEqual(pendingRows.map(row=>[row.entity_id,row.owner,row.evidence]),[
      [retained.id,'Timesheet approver',{severity:'Warning',reviewStatus:'Legacy routing',submissionId:'quality-retained-work'}],
    ]);
    assert.equal((await (await fetch(browserUrl+'/api/reports/dashboard',{headers})).json()).pendingTimesheets,1);
    const keys = [...first.issues,...second.issues].map(row => JSON.stringify([row.entity_type,row.entity_id,row.issue_type]));
    assert.equal(keys.length,first.issueCount);
    assert.equal(new Set(keys).size,keys.length);
    const dateRows=[...first.issues,...second.issues].filter(row=>row.entity_type==='Work entry');
    const assignmentIssue='Work date outside assignment coverage';
    const termsIssue='Work date outside project or commercial terms';
    assert.deepEqual(dateRows.map(row=>[row.entity_id,row.issue_type]),[
      [outsideProjectId,assignmentIssue],[missingAssignmentId,assignmentIssue],[outsideProjectId,termsIssue],
    ]);
    assert.ok(dateRows.every(row=>row.owner==='quality-1'));
    assert.equal(first.byType[assignmentIssue],2);
    assert.equal(first.byType[termsIssue],1);
    await page.getByText('Page 2 of 2',{exact:true}).waitFor();
    await page.getByRole('row').filter({hasText:'Synthetic work-date project (2023-01-06)'})
      .getByText(assignmentIssue,{exact:true}).waitFor();
    const pendingRow=page.getByRole('row').filter({hasText:pendingIssue});
    await pendingRow.getByText('Approval evidence',{exact:true}).click();
    await pendingRow.getByText('Timesheet '+retained.id,{exact:true}).waitFor();
    await pendingRow.getByText('Submission quality-retained-work',{exact:true}).waitFor();
    await pendingRow.getByText('Warning severity · Legacy routing',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Next page'}).isDisabled(),true);
    const [previous] = await Promise.all([reportPage(1),page.getByRole('button',{name:'Previous page'}).click()]);
    assert.deepEqual((await previous.json()).issues,first.issues);
    assert.ok(!first.issues.some(issue=>issue.issue_type===assignmentIssue));
    const issueFilter = page.getByRole('combobox',{name:'Issue type'});
    const workforceActions = new Map([
      ['Missing reporting manager', 'Confirm whether this person should have a manager. If so, assign the approved manager.'],
      ['Missing Teams identity link', 'If Teams delivery is required, verify the Teams link. Check sign-in separately.'],
      ['Demo data remnant', 'Confirm whether this is a test record. Review access and ownership before production handover.'],
    ]);
    for (const [type, action] of workforceActions) {
      const [response] = await Promise.all([reportPage(1), issueFilter.selectOption(type)]);
      const report = await response.json();
      assert.deepEqual(report.byType, first.byType);
      assert.equal(report.score, first.score);
      assert.ok(report.issues.some(issue => issue.entity_id === 'quality-1'));
      assert.ok(report.issues.every(issue => issue.issue_type === type && issue.suggested_action === action));
      await page.getByRole('cell', {name:action, exact:true}).first().waitFor();
    }
    const [filtered] = await Promise.all([reportPage(1),issueFilter.selectOption(assignmentIssue)]);
    const filteredReport = await filtered.json();
    assert.deepEqual(filteredReport.issues,dateRows.filter(issue=>issue.issue_type===assignmentIssue));
    assert.deepEqual(filteredReport.byType,first.byType);
    assert.equal(filteredReport.score,first.score);
    await page.getByText('2 of 2 rows',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Next page'}).count(),0);
    const [refreshed] = await Promise.all([reportPage(1),page.getByRole('button',{name:'Refresh',exact:true}).click()]);
    assert.equal(new URL(refreshed.url()).searchParams.get('issueType'),assignmentIssue);
    const [cleared] = await Promise.all([reportPage(1),issueFilter.selectOption('')]);
    assert.deepEqual((await cleared.json()).issues,first.issues);
    const button = page.getByRole('button',{name:'Export CSV',exact:true});
    await button.waitFor();
    await page.getByRole('combobox',{name:'Rows per page'}).selectOption('25');
    await page.getByRole('button',{name:'Next page'}).click();
    await page.getByText('Rows 26–50 of '+first.issueCount,{exact:true}).waitFor();
    await pool.query('update employees set name=$1 where id=$2',['Synthetic refreshed export name',journeyFixture.managerId]);
    const [download] = await Promise.all([page.waitForEvent('download'),button.click()]);
    const bytes = await readFile(await download.path());
    assert.match(bytes.toString('utf8'),/Synthetic refreshed export name/);
    const [header, ...exported] = parseCsv(bytes.toString('utf8'));
    for (const [type, action] of workforceActions) {
      const matches = exported.filter(row => row[header.indexOf('issueType')] === type);
      assert.equal(matches.length, first.byType[type]);
      assert.ok(matches.every(row => row[header.indexOf('suggestedAction')] === action));
    }
    assert.match(bytes.toString('utf8'),new RegExp(outsideProjectId));
    assert.match(bytes.toString('utf8'),new RegExp(missingAssignmentId));
    assert.match(bytes.toString('utf8'),new RegExp(lateIssue + '.*' + retained.id));
    assert.match(bytes.toString('utf8'),new RegExp(pendingIssue + '.*' + retained.id + '.*quality-retained-work.*Legacy routing'));
    assert.doesNotMatch(bytes.toString('utf8'),new RegExp(confirmedHistoricalId+'|'+validId));
    const receipts = await pool.query("select new_value from audit_logs where action='Export Data Quality' and user_id=$1",[producerId]);
    assert.equal(receipts.rowCount,1);
    assert.equal(receipts.rows[0].new_value.issueCount,first.issueCount);
    assert.equal(receipts.rows[0].new_value.sha256,createHash('sha256').update(bytes).digest('hex'));
    await pool.query("update users set employee_record_id=$2,employee_id=$3 where id=$1",
      [producerId,managerId,journeyFixture.managerEmployeeId]);
    await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='ProjectManager'",[producerId]);
    await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
      values('ProjectManager','reports.data_quality',true),('ProjectManager','reports.export',true)
      on conflict(role_name,permission_key) do update set enabled=true`);
    await pool.query(`insert into project_allocations
      (id,employee_id,project_id,percentage,start_date,end_date,status,organization_id,legal_entity_id)
      values('quality-pending-managed-assignment','quality-2',$1,20,'2023-01-03','2023-01-05','Completed',$2,$3)`,[projectId,...scope]);
    const hiddenProject='quality-hidden-approval-project';
    await pool.query(`insert into projects
      (id,project_code,name,client_id,client,manager_name,start_date,end_date,status,organization_id,legal_entity_id)
      values($1,'SYN-QUALITY-HIDDEN','Synthetic hidden approval project',$2,$3,'Synthetic unassigned manager',
        '2023-01-03','2023-01-20','Completed',$4,$5)`,
    [hiddenProject,clientId,clientName,...scope]);
    const {rows:[mixed]}=await pool.query(`insert into timesheets
      (employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id)
      values('quality-2','2023-01-15','Submitted',2,0,$1,$2) returning id`,scope);
    await pool.query(`insert into timesheet_entries(id,timesheet_id,project_id,work_type,work_date,hours)
      values($1,$3,$4,'Project Work','2023-01-12',1),($2,$3,$5,'Project Work','2023-01-12',1)`,
    [randomUUID(),randomUUID(),mixed.id,projectId,hiddenProject]);
    const switched=await fetch(browserUrl+'/api/auth/switch-role',{method:'POST',
      headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({role:'ProjectManager'})});
    assert.equal(switched.status,200);
    const managedHeaders={...headers,Authorization:'Bearer '+(await switched.json()).token};
    const managed=await (await fetch(reportUrl+'1',{headers:managedHeaders})).json();
    assert.deepEqual(managed.issues.filter(row=>row.issue_type===pendingIssue).map(row=>row.entity_id),[retained.id]);
    const managedDashboard=await (await fetch(browserUrl+'/api/reports/dashboard',{headers:managedHeaders})).json();
    assert.equal(managedDashboard.pendingTimesheets,1);
    assert.equal(managedDashboard.dataQuality.byType[pendingIssue],1);
    const managedExport=await fetch(browserUrl+'/api/reports/data-quality/export',{method:'POST',headers:managedHeaders});
    assert.equal(managedExport.status,200);
    const managedCsv=(await managedExport.json()).csv;
    assert.match(managedCsv,new RegExp(pendingIssue+'.*'+retained.id));
    assert.doesNotMatch(managedCsv,new RegExp(mixed.id));
    assert.equal((await (await fetch(browserUrl+'/api/reports/dashboard',{headers})).json()).pendingTimesheets,2);
    await pool.query('update users set employee_record_id=null,employee_id=null where id=$1',[producerId]);

    await pool.query("update role_permissions set enabled=false where role_name=$1 and permission_key='reports.export'",[producer.session.role]);
    await button.click();
    await page.getByText('The export could not be confirmed. Check your access and try again.',{exact:true}).waitFor();
    assert.equal(downloads.length,1);
    // Make the week explicit and keep older submissions in the same database.
    await pool.query(`insert into reporting_periods(id,organization_id,legal_entity_id,code,name,starts_on,ends_on,status,frequency)
      values('dashboard-week',$1,$2,'DASH-WEEK','Dashboard test week','2031-01-06','2031-01-12','Open','Weekly')`,[journeyFixture.organizationId,journeyFixture.legalEntityId]);
    await pool.query(`insert into timesheets(employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id)
      values('quality-1','2031-01-05','Approved',1,1,$1,$2),('quality-2','2031-01-12','Draft',1,1,$1,$2),
      ('quality-3','2031-01-12','Submitted',1,1,$1,$2)`,[journeyFixture.organizationId,journeyFixture.legalEntityId]);
    // Put the three test workers first in the dashboard's name ordering.
    await pool.query("update employees set name='A dashboard worker '||id where id in ('quality-1','quality-2','quality-3')");
    const missingUrl=browserUrl+'/api/reports/dashboard/missing-submissions?date=2031-01-08';
    const scoped=await fetch(missingUrl,{headers});
    assert.equal(scoped.status,200);
    const weekly=await scoped.json();
    assert.equal(weekly.period.id,'dashboard-week');
    assert.deepEqual(weekly.workers.slice(0,2).map(w=>w.id),['quality-1','quality-2']);
    assert.ok(!weekly.workers.some(w=>w.id==='quality-3'));
    assert.equal((await (await fetch(missingUrl+'&directorId=outside-director',{headers})).json()).total,0);
    assert.equal((await fetch(missingUrl,{headers:{...headers,'X-Legal-Entity-Id':journeyFixture.otherLegalEntityId}})).status,403);
    await page.goto(browserUrl+'/');
    const deployment=page.getByRole('region',{name:'Client planned hours'});
    await deployment.getByLabel('Planning date').fill('2100-01-04');
    await deployment.getByText('No eligible hours planned in this scope on this date.').waitFor();
    const review=page.getByRole('region',{name:'Weekly missing timesheets'});
    await review.getByLabel('Week containing').fill('2031-01-08');
    await review.getByText('A dashboard worker quality-1',{exact:true}).waitFor();
    await review.getByRole('button',{name:'Review reminder'}).first().click();
    await review.getByRole('button',{name:'Inspect reminder eligibility'}).click();
    await review.getByRole('article',{name:'Current deadline notice source'}).waitFor();
    await review.getByLabel('Deadline evaluation reason').fill('Check the selected weekly submission');
    await review.getByRole('button',{name:'Record current deadline evaluation'}).click();
    await review.getByRole('article',{name:'Deadline evaluation receipt 1'}).getByText(/NoEvent/).waitFor();
    assert.equal((await pool.query("select count(*)::int n from audit_logs where module='Dashboard' and action='Notify'")).rows[0].n,0);
    await review.getByLabel('Week containing').fill('2032-01-08');
    await review.getByText('No unique weekly reporting period covers this date.').waitFor();
    await pool.query("update role_permissions set enabled=false where role_name=$1 and permission_key='timesheets.submit'",[producer.session.role]);
    assert.equal((await fetch(missingUrl,{headers})).status,403);
    await review.getByLabel('Week containing').fill('2031-01-08');
    await review.getByText('Submission report unavailable.').waitFor();
    await pool.query("update role_permissions set enabled=false where role_name=$1 and permission_key='allocations.view'",[producer.session.role]);
    await deployment.getByRole('button',{name:'Refresh'}).click();
    await deployment.getByText('Client deployment unavailable.').waitFor();
    await verifyClientMasterExport({pool,page,browserUrl,producerId,producer,reviewer,fixture:journeyFixture});
    await verifyCatalogDirectoryExports({pool,page,browserUrl,producerId,producer,reviewer,fixture:journeyFixture});

    await pool.query("insert into role_permissions(role_name,permission_key,enabled) select role,key,true from "+
      "(values ('Admin','timesheets.submit'),('Admin','settings.manage'),('Admin','reports.export'),"+
      "('ProjectManager','employees.view'),('ProjectManager','timesheets.submit')) permissions(role,key) "+
      "on conflict(role_name,permission_key) do update set enabled=true");
    const {rows:[{today,tomorrow}]}=await pool.query("select (now() at time zone 'UTC')::date::text today,"+
      "((now() at time zone 'UTC')::date+1)::text tomorrow");
    const overduePeriod='quality-overdue-week', gracePeriod='quality-grace-week';
    await pool.query("insert into reporting_periods(id,organization_id,legal_entity_id,code,name,starts_on,ends_on,status,frequency) "+
      "values($1,$3,$4,'OVERDUE','Synthetic overdue week',$6,$6,'Open','Weekly'),"+
      "($2,$3,$5,'GRACE','Synthetic grace week',$6,$6,'Open','Weekly'),"+
      "('quality-future-week',$3,$4,'FUTURE','Synthetic future week',$7,$7,'Open','Weekly')",
      [overduePeriod,gracePeriod,...scope,journeyFixture.otherLegalEntityId,today,tomorrow]);
    await pool.query("update employees set joining_date=$3 where organization_id=$1 and legal_entity_id=$2 "+
      "and status='Active' and id not in ('quality-1','quality-2','quality-3') and (exit_date is null or exit_date>=$3)",
      [...scope,tomorrow]);
    await pool.query("insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id) "+
      "values('quality-other-grace','SYN-GRACE','Synthetic grace-period worker','quality-grace@example.test','Consultant','Delivery','US','director-journey','Active',$1,$2)",
      [organizationId,journeyFixture.otherLegalEntityId]);
    await pool.query("insert into timesheets(employee_id,week_ending,status,total_hours,billable_hours,organization_id,legal_entity_id) "+
      "values('quality-1',$3,'Approved',1,1,$1,$2),('quality-2',$3,'Draft',1,1,$1,$2)",[...scope,today]);
    const otherHeaders={...headers,Authorization:'Bearer '+reviewer.token,'X-Legal-Entity-Id':journeyFixture.otherLegalEntityId};
    const configureDeadline=async (activeHeaders,graceMinutes)=>{
      const response=await fetch(browserUrl+'/api/v1/work-capture-policy',{method:'POST',
        headers:{...activeHeaders,'Content-Type':'application/json'},body:JSON.stringify({
          expectedLatestId:null,effectiveFrom:today,minimumIncrement:'0.25',dailyMaximum:'8',weeklyMaximum:'40',
          commentRequired:false,submissionDeadline:{anchor:'weekly-end-date',timezone:'UTC',
            daysAfterPeriodEnd:0,time:'00:00',graceMinutes,lateTreatment:'warn'},
        })});
      assert.equal(response.status,201,await response.clone().text());
      return response.json();
    };
    const capture=await configureDeadline(headers,0);
    await configureDeadline(otherHeaders,1440);
    const issueType='Missing timesheet submission', expectedIds=['quality-2/'+overduePeriod,'quality-3/'+overduePeriod];
    const overdue=await (await fetch(reportUrl+'1',{headers})).json();
    assert.equal(overdue.byType[issueType],2);
    const overdueNext=await (await fetch(reportUrl+'2',{headers})).json();
    const rows=[...overdue.issues,...overdueNext.issues].filter(row=>row.issue_type===issueType);
    assert.deepEqual(rows.map(row=>row.entity_id).sort(),expectedIds);
    assert.deepEqual(rows[0].evidence,{severity:'Warning',periodId:overduePeriod,periodCode:'OVERDUE',
      periodStartsOn:today,periodEndsOn:today,submissionPolicyId:capture.id,
      deadlineAt:today+'T00:00:00Z',graceEndsAt:today+'T00:00:00Z'});
    const withGrace=await (await fetch(reportUrl+'1',{headers:otherHeaders})).json();
    assert.equal(withGrace.byType[issueType],undefined);
    const projectScoped=await (await fetch(filterUrl(1,issueType),{headers:managedHeaders})).json();
    assert.equal(projectScoped.byType[issueType],undefined);
    assert.deepEqual(projectScoped.issues,[]);
    assert.deepEqual((await (await fetch(filterUrl(1,issueType),{headers:otherHeaders})).json()).issues,[]);
    assert.equal((await (await fetch(browserUrl+'/api/reports/dashboard',{headers})).json()).dataQuality.byType[issueType],2);

    const initialPage=reportPage(1);
    await page.goto(browserUrl+'/reports/data-quality');
    await initialPage;
    await Promise.all([reportPage(1),issueFilter.selectOption(issueType)]);
    await page.getByText('2 of 2 rows',{exact:true}).waitFor();
    const overdueRow=page.getByRole('row').filter({hasText:'A dashboard worker quality-2'}).filter({hasText:issueType});
    await overdueRow.getByText('Submission deadline evidence',{exact:true}).click();
    await overdueRow.getByText('Grace ended '+today+' 00:00 UTC',{exact:true}).waitFor();
    const [overdueResponse,overdueDownload]=await Promise.all([
      page.waitForResponse(response=>new URL(response.url()).pathname==='/api/reports/data-quality/export'),
      page.waitForEvent('download'),button.click(),
    ]);
    assert.equal(overdueResponse.status(),200);
    const overdueBytes=await readFile(await overdueDownload.path());
    const overdueExport=await overdueResponse.json();
    assert.equal(overdueExport.issueCount,2);
    assert.deepEqual(overdueBytes,Buffer.from(overdueExport.csv));
    const importedCsv=parseCsv(overdueBytes.toString('utf8'));
    const [columns,...csvIssues]=importedCsv;
    const category=columns.indexOf('issueType'), entity=columns.indexOf('entityId'), grace=columns.indexOf('graceEndsAt');
    const filterColumn=columns.indexOf('filterIssueType');
    assert.ok(category>=0 && entity>=0 && grace>=0 && filterColumn>=0);
    assert.ok(csvIssues.every(row=>row[category]===issueType && row[filterColumn]===issueType));
    assert.deepEqual(csvIssues.map(row=>[row[entity],row[grace]]).sort(),
      expectedIds.map(id=>[id,today+'T00:00:00Z']));
    const digest=createHash('sha256').update(overdueBytes).digest('hex');
    assert.equal(overdueExport.sha256,digest);
    const filteredReceipts=await pool.query("select new_value from audit_logs where action='Export Data Quality' "+
      "and user_id=$1 and new_value->>'sha256'=$2",[producerId,digest]);
    assert.equal(filteredReceipts.rowCount,1);
    assert.deepEqual(filteredReceipts.rows[0].new_value.filters,{issueType});
    assert.equal(filteredReceipts.rows[0].new_value.issueCount,2);
    await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='timesheets.submit'");
    const revoked=await (await fetch(filterUrl(1,issueType),{headers})).json();
    assert.equal(revoked.byType[issueType],undefined);
    assert.deepEqual(revoked.issues,[]);
  } finally {
    await browser.close();
  }
});
console.log('Data Quality filters scoped rows before pagination, audits the selected CSV and withholds files after permission revocation.');
