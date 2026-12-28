import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {chromium} from 'playwright';
import {activity,authorization,settings,oid,tenant,key} from './support/personal-teams-fixture.mjs';
import {commercialFixture as f,withCommercialDatabase,migrateCommercialDatabase,seedCommercialReferences,seedCommercialLegacyWork,seedCommercialIdentities,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {amendmentToday,addUtcDays} from './support/commercial-amendments-test.mjs';
import {workPermissions,grantWorkPermissions,workSnapshot} from './support/work-assignment-test.mjs';
const rootDir=fileURLToPath(new URL('../',import.meta.url)),projectId='project-synthetic-role-acceptance',original='<script>window.syntheticRoleExecuted=true</script>',corrected='Synthetic corrected assigned-project work',reason='Synthetic named approver requests correction';
// Named Employee UI submission is mandatory here. Do not replace it with an
// Admin/API submission or enable the Admin demo self-submission setting.
await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);await seedCommercialReferences(pool);await seedCommercialLegacyWork(pool);const identities=await seedCommercialIdentities(pool);await grantWorkPermissions(pool);
 const workerPermissions=['employee_workspace.view','employees.view','projects.view','timesheets.submit','leave.self_service','notifications.view'];
 identities.reader.employeeRecordId=f.ownerId;identities.reader.employeeId=(await pool.query('select employee_id from employees where id=$1',[f.ownerId])).rows[0].employee_id;
 await pool.query('update users set employee_record_id=$1,employee_id=$2 where id=$3',[f.ownerId,identities.reader.employeeId,identities.reader.id]);
 // Existing allowed work permissions only, inside this disposable fixture.
 await pool.query("insert into role_permissions(role_name,permission_key,enabled) select 'Employee',key,true from unnest($1::text[]) key on conflict(role_name,permission_key) do update set enabled=true",[workerPermissions]);
 const today=await amendmentToday(pool),weekday=new Date(`${today}T00:00:00Z`).getUTCDay(),currentMonday=addUtcDays(today,weekday===6?2:weekday===0?1:1-weekday),monday=addUtcDays(currentMonday,-7),friday=addUtcDays(monday,4),futureFriday=addUtcDays(currentMonday,4);
 await pool.query(`insert into reporting_periods(id,organization_id,legal_entity_id,code,name,starts_on,ends_on,status,frequency) values
  ('role-acceptance-past',$1,$2,'SYN-ROLE-PAST','Synthetic role past',$3,$4,'Open','Weekly'),
  ('role-acceptance-current',$1,$2,'SYN-ROLE-CURRENT','Synthetic role current',$5,$6,'Open','Weekly')`,[f.organizationId,f.legalEntityId,addUtcDays(monday,-2),friday,addUtcDays(currentMonday,-2),futureFriday]);
 await pool.query(`insert into projects(id,project_code,name,client_id,client,manager_id,manager_name,project_type,billable,start_date,end_date,status,country,organization_id,legal_entity_id)
  values($1,'SYNTHETIC-ROLE-ACCEPTANCE','Synthetic assigned role project',$2,'Synthetic commercial local client',$3,'Synthetic project manager','Synthetic neutral legacy',true,$4,$5,'Active','US',$6,$7)`,[projectId,f.clientId,f.ownerId,addUtcDays(monday,-7),addUtcDays(today,14),f.organizationId,f.legalEntityId]);
 const legacyBefore=(await pool.query('select to_jsonb(t) value from timesheet_entries t where id=$1',[f.workId])).rows;
 await pool.query("insert into identity_provider_links(employee_id,provider,provider_subject) values($1,'entra',$2)",[f.ownerId,oid]);
 await pool.query("insert into teams_user_links(employee_id,teams_user_id,teams_tenant_id) values($1,$2,$3)",[f.ownerId,oid,tenant]);
 await pool.query("insert into module_release_decisions(organization_id,environment,module,revision,enabled,evidence,owner_id) values($1,'test','teams',1,true,'Synthetic browser',$2)",[f.organizationId,identities.manager.id]);
 await withCommercialApi({databaseUrl,identities,personalBot:{...settings,key}},async({baseUrl:apiUrl,request,tokenFor})=>{
  const allocation=await request('/api/allocations',{method:'POST',body:{employee_id:f.ownerId,project_id:projectId,percentage:20,start_date:monday,end_date:friday,billable:true,status:'Active',role_on_project:'Synthetic delivery role',comments:'Synthetic named-role acceptance'}});assert.equal(allocation.status,200,JSON.stringify(allocation.body));
  const modes=await request('/api/v1/work-capture-modes/settings',{method:'POST',body:{expectedLatestId:null,enabledModes:['weekly','daily']}});assert.equal(modes.status,201);
  for(const path of ['/api/projects','/api/allocations','/api/timesheets','/api/settings'])assert.equal((await request(path,{identity:identities.reader})).status,200,path+' must be available under the existing authorized Employee work role');
  const fixtureServer = await startFixtureServer({root: rootDir, fixtures: ['work-submission-history'], apiUrl});let browser;
  try{
   const baseUrl=fixtureServer.url;browser=await chromium.launch({headless:true});const errors=[],external=[],workerWrites=[];
   const contextFor=async identity=>{const isWorker=identity===identities.reader,context=await browser.newContext({viewport:{width:1500,height:1100},timezoneId:'Pacific/Kiritimati'});await context.addInitScript(({session,scope,token})=>{sessionStorage.setItem('workos_session',JSON.stringify(session));sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));sessionStorage.setItem('workos_api_token',token);},{session:{id:isWorker?f.ownerId:identity.id,employeeId:isWorker?identities.reader.employeeId:identity.id,name:isWorker?'Synthetic named employee':'Synthetic named approver',role:identity.role,permissionRole:identity.role,permissions:isWorker?workerPermissions:workPermissions},scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(identity)});return context;};
   const workerContext=await contextFor(identities.reader),approverContext=await contextFor(identities.manager),worker=await workerContext.newPage(),approver=await approverContext.newPage();
   for(const page of [worker,approver]){page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).origin!==baseUrl)external.push(r.url());});}
   worker.on('request',r=>{if(new URL(r.url()).pathname==='/api/timesheets'&&r.method()==='POST')workerWrites.push(r.postDataJSON());});
   const ready=page=>page.waitForFunction(()=>{const select=document.querySelector('select[aria-label="Capture mode"]');return select&&!select.disabled;});
   const mutate=async(page,name,path='/api/timesheets',method='POST')=>{const pending=page.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()===method);await page.getByRole('button',{name,exact:true}).click();const response=await pending;assert.equal(response.status(),200,await response.text());return response.json();};
   const remarks=async(note,evidence,reference)=>{await worker.getByRole('button',{name:'Edit Monday remark',exact:true}).click();await worker.getByPlaceholder('Describe your work for this day in detail...',{exact:true}).fill(note);await worker.getByLabel('Evidence URL (optional)',{exact:true}).fill(evidence);await worker.getByLabel('Task / ticket / milestone reference (optional)',{exact:true}).fill(reference);await worker.getByRole('button',{name:'Save Daily Remark',exact:true}).click();};
   const raw=async id=>(await request('/api/timesheets',{identity:identities.reader})).body.find(row=>row.id===id);
   const entry='log Mon 2h internal';
   const message=await fetch(apiUrl+'/api/integrations/teams/messages',{
     method:'POST',headers:{'content-type':'application/json',authorization:await authorization()},body:JSON.stringify(activity(entry))});
   assert.equal(message.status,200);
   const {rows:[preview]}=await pool.query('select receipt_id from personal_teams_previews');
   await worker.goto(baseUrl+'/tests/fixtures/work-submission-history.html?teamsPreview='+preview.receipt_id);
   await worker.getByText(/From Teams · Review the date/).waitFor();
   assert.equal(await worker.getByLabel('Quick entry lines').inputValue(),entry);
   assert.equal(workerWrites.length,0,'Teams handoff only populates the review editor');

   // Saturday is always inside this UTC week and never later than the server date.
   const saturday=addUtcDays(currentMonday,-2);
   const line='log Sat 1.5h internal #W-7';
   const handoff=await fetch(apiUrl+'/api/integrations/teams/messages',{
     method:'POST',headers:{'content-type':'application/json',authorization:await authorization()},body:JSON.stringify(activity(line))});
   assert.equal(handoff.status,200);
   const {rows:[link]}=await pool.query('select receipt_id from personal_teams_previews where entry=$1',[line]);
   const openSaturday=async()=>{
     await worker.goto(baseUrl+'/tests/fixtures/work-submission-history.html?teamsPreview='+link.receipt_id);
     await worker.getByText(/From Teams · Review the date/).waitFor();
   };
   const changeModes=async enabledModes=>{
     const path='/api/v1/work-capture-modes/settings';
     const expectedLatestId=(await request(path)).body.latestId;
     assert.equal((await request(path,{method:'POST',body:{expectedLatestId,enabledModes}})).status,201);
   };
   const show=worker.getByRole('button',{name:'Show Sat '+saturday,exact:true});
   await changeModes(['weekly']);
   await openSaturday();
   await worker.getByText('Daily entry is unavailable for '+saturday,{exact:false}).waitFor();
   assert.equal(await show.count(),0);
   assert.equal(await worker.getByLabel('Work date',{exact:true}).count(),0);
   await changeModes(['weekly','daily']);
   await worker.setViewportSize({width:390,height:844});
   await openSaturday();
   await show.waitFor();
   assert.equal(await worker.getByRole('button',{name:/Add .* to editor/}).count(),0);
   await worker.getByLabel('Quick entry lines').fill('log Sat 2h internal');
   assert.equal(await show.count(),0,'an edited line is no longer a Teams handoff');
   await openSaturday();
   await show.press('Enter');
   await worker.getByText(/From Teams · Review the date/).waitFor();
   const region=worker.getByRole('region',{name:'Quick entry review'});
   assert.equal(await worker.getByLabel('Work date',{exact:true}).inputValue(),'0');
   assert.equal(await worker.getByLabel('Capture mode',{exact:true}).inputValue(),'daily');
   assert.equal(await worker.getByLabel('Quick entry lines').inputValue(),line);
   assert.ok(await region.evaluate(el=>el===document.activeElement && el.scrollWidth<=el.clientWidth));
   assert.ok((await region.innerText()).includes(saturday+' · Internal · #W-7'));
   assert.equal(await show.count(),0);
   await worker.getByRole('button',{name:'Add Non-client Work',exact:true}).click();
   const unsaved=worker.locator('tbody tr').last().getByPlaceholder('0.0',{exact:true});
   await unsaved.fill('0.5');
   await worker.getByLabel('Work date',{exact:true}).selectOption('1');
   await show.click();
   await region.getByText(/already has an entry/).waitFor();
   assert.equal(await unsaved.inputValue(),'0.5','the shortcut preserves existing edits and checks duplicates');
   assert.equal(await region.getByRole('button',{name:/Add .* to editor/}).count(),0);
   await unsaved.fill('');
   await worker.locator('tbody tr').last().getByLabel('Remove visible entry').click();
   await worker.getByLabel('Capture mode',{exact:true}).selectOption('weekly');
   await show.waitFor();
   await pool.query("update personal_teams_previews set expires_at=now()-interval '1 second' where receipt_id=$1",[link.receipt_id]);
   await show.click();
   await worker.getByText(/Teams entry unavailable/).waitFor();
   assert.equal(await worker.getByLabel('Quick entry lines').inputValue(),'');
   assert.equal(await worker.getByRole('button',{name:/Add .* to editor/}).count(),0);
   assert.equal(workerWrites.length,0,'switching date must not save or submit work');
   await worker.setViewportSize({width:1500,height:1100});
   await worker.goto(`${baseUrl}/tests/fixtures/work-submission-history.html`);await ready(worker);await worker.getByRole('button',{name:'Previous week',exact:true}).click();await ready(worker);await worker.getByRole('heading',{name:'My Worklog',exact:true}).waitFor();assert.equal(await worker.getByRole('heading',{name:'Admin Self-Log Test',exact:true}).count(),0);
   const assertFits = async (locked=false) => {
     assert(await worker.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Work entry fits the viewport');
     if (locked) return;
     assert(await worker.getByRole('table', {name:'Work entries'}).evaluate(el => el.scrollWidth <= el.clientWidth));
   };
   await worker.getByLabel('Capture mode',{exact:true}).selectOption('weekly');
   for (const width of [1440, 768, 390, 320]) {
     await worker.setViewportSize({width, height:844});
     await assertFits();
     assert(await worker.getByRole('button', {name:'Save Draft',exact:true}).isVisible());
     assert(await worker.getByLabel('Monday hours for entry 1', {exact:true}).isVisible());
     const edit = worker.getByRole('button', {name:'Edit Monday remark',exact:true});
     await edit.press('Enter');
     const dialog = worker.getByRole('dialog',{name:'Entry remarks'});
     await dialog.waitFor();
     assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
     await worker.keyboard.press('Escape');
     await dialog.waitFor({state:'hidden'});
     assert(await edit.evaluate(el => document.activeElement === el));
   }
   assert.equal(workerWrites.length,0);
   await worker.getByLabel('Capture mode',{exact:true}).selectOption('daily');
   await worker.getByLabel('Work date',{exact:true}).selectOption('2');
   await assertFits();
   const row = worker.locator('tbody tr').first();
   await row.locator('select').nth(1).selectOption(projectId);
   await remarks(original, '', '');
   const save = worker.getByRole('button',{name:'Save Draft',exact:true});
   const submit = worker.getByRole('button',{name:'Submit for Approval',exact:true});
   await worker.getByRole('alert').filter({hasText:'has no work entry'}).waitFor();
   assert(await save.isDisabled() && await submit.isDisabled());
   await worker.getByLabel('Work date',{exact:true}).selectOption('3');
   assert(await save.isDisabled(), 'Changing the visible date must not lose an unlinked remark');
   await worker.getByLabel('Work date',{exact:true}).selectOption('2');
   await row.getByPlaceholder('0.0',{exact:true}).fill('0.25000000000000001');
   await remarks(original,'https://example.test/evidence/original?version=1#note','TASK-ROLE-1');
   await worker.getByRole('button',{name:'Add Non-client Work',exact:true}).click();
   const internal = worker.locator('tbody tr').last();
   await internal.getByPlaceholder('0.0',{exact:true}).fill('1.5');
   const totals = worker.locator('dl[aria-label="Weekly hours"]');
   assert.equal(await totals.getByText('1.75000000000000001h',{exact:true}).count(), 1);
   assert.equal(await totals.getByText('1.5h',{exact:true}).count(), 1);
   // A page can fit while one quantity wraps across several lines inside its cell.
   const checkHours = async (width, expected, locked=false) => {
     await worker.setViewportSize({width, height:844});
     await assertFits(locked);
     const figures = await worker.locator('dl[aria-label="Weekly hours"] dd, td.entry-total, details article strong, section[aria-label="Daily hours"] strong').evaluateAll(elements =>
       elements.map(el => {
         const range = document.createRange();
         range.selectNodeContents(el);
         // The unit suffix can be a separate text node on the same line.
         const parts = [...range.getClientRects()];
         const box = el.getBoundingClientRect();
         return {
           text: el.textContent,
           fits: parts.length > 0 && parts.every(part => Math.abs(part.top - parts[0].top) < 1 &&
             part.left >= box.left - 1 && part.right <= box.right + 1) && el.scrollWidth <= el.clientWidth + 1,
         };
       }));
     assert.deepEqual(figures.map(figure => figure.text),expected);
     assert.deepEqual(figures.filter(figure => !figure.fits),[],`exact hours stay together at ${width}px`);
     const actions = worker.getByRole('region',{name:'Work period'}).getByRole('button');
     assert(await actions.evaluateAll(buttons => buttons.every(button =>
       button.offsetHeight >= 44 && button.scrollWidth <= button.clientWidth + 1)), 'period actions fit without losing their touch target');
   };
   for (const width of [320, 390, 492, 552, 768, 960, 1000, 1024, 1128, 1180, 1440]) {
     await checkHours(width,['1.75000000000000001h','0.25000000000000001h','0h','1.5h','0.25000000000000001','1.5','1.75000000000000001h']);
   }
   await worker.setViewportSize({width:320,height:844});
   await assertFits();
   await internal.getByRole('button',{name:'Remove visible entry'}).click();
   assert.equal(workerWrites.length,0);
   await assertFits();
   assert.equal(await worker.getByText('Total Client Hours',{exact:true}).count(),0);
   assert.equal(await totals.getByText('0.25000000000000001h',{exact:true}).count(),2);
   const draft=await mutate(worker,'Save Draft');await worker.getByText('Draft timesheet saved.',{exact:true}).waitFor();assert.equal(draft.status,'Draft');assert.equal(draft.total_hours,'0.25000000000000001');
   await worker.getByRole('button',{name:'Reload work',exact:true}).click();await ready(worker);await worker.getByLabel('Capture mode',{exact:true}).selectOption('weekly');const submitted=await mutate(worker,'Submit for Approval');await worker.getByText('Timesheet submitted for review.',{exact:true}).waitFor();assert.equal(submitted.id,draft.id);assert.equal(submitted.status,'Submitted');
   await worker.getByText('Awaiting Review',{exact:true}).waitFor();
   assert.equal(await worker.getByText('Draft Status',{exact:true}).count(),0);
   const exact = '0.25000000000000001';
   await worker.getByText('Week details',{exact:true}).click();
   const item=worker.locator('details article').filter({hasText:original});
   await item.getByText('Reference: TASK-ROLE-1',{exact:true}).waitFor();
   await item.getByText('No category recorded',{exact:true}).waitFor();
   const evidence=item.getByRole('link',{name:'Open evidence'});
   assert.equal(await evidence.getAttribute('href'),'https://example.test/evidence/original?version=1#note');
   assert.equal(await evidence.getAttribute('rel'),'noopener noreferrer');
   for (const width of [320, 768, 1440]) {
     await checkHours(width,[exact+'h',exact+'h','0h','0h','0h','0h',exact+'h','0h','0h','0h','0h',exact+'h'],true);
   }
   await assertFits(true);
   await worker.setViewportSize({width:1500,height:1100});
   assert.equal(submitted.work_assurance.sequence,1);const headerId=submitted.id;
   assert.equal(workerWrites.at(-1).status,'Submitted');assert.equal(workerWrites.at(-1).capture_mode,'weekly');assert.equal(workerWrites.at(-1).employee_id,f.ownerId);
   const snapshots=async()=>(await pool.query('select id,sequence,actor_id,entries from work_submission_evidence where timesheet_id=$1 order by sequence',[headerId])).rows;const first=(await snapshots())[0];assert.equal(first.actor_id,identities.reader.id);assert.equal(first.entries[0].hours,'0.25000000000000001');assert.equal(first.entries[0].remark,original);assert.equal(first.entries[0].evidenceUrl,'https://example.test/evidence/original?version=1#note');assert.equal(first.entries[0].workReference,'TASK-ROLE-1');assert.equal(first.entries[0].kind,'legacy-neutral');
   const submittedState=await workSnapshot(pool);assert.equal((await request(`/api/timesheets/${headerId}/status`,{method:'PATCH',identity:identities.reader,body:{status:'Approved'}})).status,403);assert.deepEqual(await workSnapshot(pool),submittedState);
   const immutable=async()=>{const current=await raw(headerId),attempt={...workerWrites.at(-1),expected_write_token:current.write_token,status:'Draft'};const prior=await workSnapshot(pool),result=await request('/api/timesheets',{method:'POST',identity:identities.reader,body:attempt});assert.equal(result.status,409);assert.equal(result.body.code,'WORK_HISTORY_IMMUTABLE');assert.deepEqual(await workSnapshot(pool),prior);};await immutable();
   const selectReview=async()=>{await approver.goto(`${baseUrl}/tests/fixtures/work-submission-history.html`);await approver.getByRole('button',{name:'Review work',exact:true}).click();const line=approver.locator('tbody tr').filter({hasText:friday});await line.waitFor();await line.click();};
   await selectReview();
   await approver.getByText('No category recorded',{exact:true}).first().waitFor();
   await approver.getByRole('button',{name:'Request changes',exact:true}).click();await approver.getByRole('button',{name:'Send Back',exact:true}).click();await approver.getByText('A rejection reason is required before sending this timesheet back.',{exact:true}).waitFor();assert.deepEqual(await workSnapshot(pool),submittedState);await approver.getByLabel('Rejection reason',{exact:true}).fill(reason);await mutate(approver,'Send Back',`/api/timesheets/${headerId}/status`,'PATCH');
   await worker.getByRole('button',{name:'Reload work',exact:true}).click();await ready(worker);await worker.getByText(`"${reason}"`,{exact:true}).waitFor();
   const correction = worker.getByRole('region',{name:'Returned for correction'});
   const monday = correction.getByRole('button',{name:/Monday .*Entry 1/});
   const beforeJump = workerWrites.length;
   await worker.getByLabel('Capture mode',{exact:true}).selectOption('weekly');
   const action=name=>worker.getByRole('button',{name,exact:true});
   const compact=worker.getByRole('region',{name:'Time entries'});
   await action('Compact editor').click();
   await action('Reload work').click();
   await compact.getByRole('table',{name:'Weekly entries'}).waitFor();
   await action('Day').click();
   await compact.getByRole('button',{name:/^Mon .*1 entry/}).click();
   await action('Reload work').click();
   await compact.getByRole('button',{name:/^Mon .*1 entry/,pressed:true}).waitFor();
   await action('Week').click();
   await action('Detailed editor').click();
   await worker.getByRole('button',{name:'Add Project Entry',exact:true}).click();
   const fridayCell = worker.getByLabel('Friday hours for entry 2',{exact:true});
   await fridayCell.fill('5');
   const fridayJump = correction.getByRole('button',{name:/Friday .*Entry 2/});
   assert.equal(await correction.getByRole('button').count(),2);
   assert.ok((await monday.innerText()).includes('Synthetic assigned role project'));
   assert.ok((await monday.innerText()).includes(exact+'h'));
   for (const width of [320, 768, 1440]) {
     await worker.setViewportSize({width,height:844});
     await assertFits();
     assert.ok(await fridayJump.evaluate(el => el.scrollWidth <= el.clientWidth && el.clientHeight >= 44));
     await fridayJump.press('Enter');
     assert.ok(await fridayCell.evaluate(el => el === document.activeElement));
   }
   await fridayCell.fill('25');
   await fridayJump.getByText('Check hours').waitFor();
   await action('Compact editor').click();
   await correction.getByText('"'+reason+'"',{exact:true}).waitFor();
   assert.ok(await correction.evaluate(el=>Boolean(el.compareDocumentPosition(
     document.querySelector('[aria-label="Time entries"]')) & Node.DOCUMENT_POSITION_FOLLOWING)));
   await compact.getByText('Jump to hours in this view',{exact:true}).press('Enter');
   const invalidJump=compact.getByRole('button',{name:/Fri .*Check hours/});
   await invalidJump.press('Enter');
   assert.equal(await worker.evaluate(()=>document.activeElement.value),'25');
   assert.ok(await action('Review week').isDisabled());
   await action('Day').click();
   await compact.getByRole('button',{name:/^Mon .*1 entry/}).press('Enter');
   await assertFits(true);
   const compactMonday=compact.getByRole('button',{name:/^Mon .*Entry 1 .*Synthetic assigned role project/});
   await compactMonday.press('Enter');
   assert.equal(await worker.evaluate(()=>document.activeElement.value),exact);
   assert.ok(await action('Save Draft').isDisabled(),'hidden invalid Friday blocks daily save');
   assert.equal(workerWrites.length,beforeJump);
   await action('Week').click();
   await action('Detailed editor').click();
   assert.equal(await fridayCell.inputValue(),'25');
   await monday.click();
   const monCell = worker.getByLabel('Monday hours for entry 1',{exact:true});
   assert.ok(await monCell.evaluate(el => el === document.activeElement));
   assert.equal(await monCell.inputValue(),exact);
   assert.equal(await fridayCell.inputValue(),'25');
   assert.ok(await submit.isDisabled());
   assert.equal(await correction.getByRole('radio').count(),0);
   await worker.getByLabel('Capture mode',{exact:true}).selectOption('daily');
   await worker.getByLabel('Work date',{exact:true}).selectOption('2');
   const days=correction.getByRole('group',{name:'Choose a day to review'});
   const monDay=days.getByRole('radio',{name:/Monday .*1 entry/});
   const friDay=days.getByRole('radio',{name:/Friday .*1 entry/});
   assert.equal(await days.getByRole('radio').count(),7);
   assert.ok(await monDay.isChecked());
   await worker.setViewportSize({width:320,height:844});
   await assertFits();
   await monDay.press('ArrowLeft');
   assert.ok(await days.getByRole('radio',{name:/Sunday .*0 entries/}).isChecked());
   assert.equal(await correction.getByRole('button').count(),0);
   await worker.keyboard.press('ArrowRight');
   assert.ok(await monDay.isChecked());
   assert.equal(await fridayJump.count(),0);
   await monday.press('Enter');
   assert.ok(await monCell.evaluate(el => el === document.activeElement));
   assert.equal(await monCell.inputValue(),exact);
   await friDay.press('Space');
   assert.equal(await worker.getByLabel('Work date',{exact:true}).inputValue(),'6');
   assert.equal(await monday.count(),0);
   const dailyFriday = worker.getByLabel('Friday hours for entry 1',{exact:true});
   await correction.getByRole('button',{name:/Friday .*Entry 1/}).click();
   assert.ok(await dailyFriday.evaluate(el => el === document.activeElement));
   assert.equal(await dailyFriday.inputValue(),'25');
   assert.ok(await submit.isDisabled());
   await worker.getByRole('button',{name:'Remove visible entry'}).click();
   assert.ok(await days.getByRole('radio',{name:/Friday .*0 entries/}).isChecked());
   await worker.setViewportSize({width:1440,height:844});
   assert.equal(await correction.getByRole('button').count(),0);
   assert.equal(workerWrites.length,beforeJump);
   await worker.getByLabel('Work date',{exact:true}).selectOption('2');
   await remarks(corrected,'https://example.test/evidence/corrected','TASK-ROLE-2');
   await worker.getByLabel('Capture mode',{exact:true}).selectOption('weekly');
   await action('Compact editor').click();
   await compact.getByRole('textbox',{name:/hours for Mon/}).fill('0.50000000000000001');
   await action('Review week').click();
   await worker.getByRole('dialog',{name:'Review week'}).getByText('Review week · 0.50000000000000001h').waitFor();
   assert.equal(workerWrites.length,beforeJump);
   const second=await mutate(worker,'Submit for Approval');
   await worker.getByText('Timesheet submitted for review.',{exact:true}).waitFor();
   assert.equal(second.id,headerId);
   assert.equal(second.work_assurance.sequence,2);
   const two=await snapshots();
   assert.equal(two.length,2);
   assert.deepEqual(two[0],first);
   assert.equal(two[1].actor_id,identities.reader.id);
   assert.equal(two[1].entries[0].remark,corrected);
   assert.equal(two[1].entries[0].hours,'0.50000000000000001');
   assert.equal(await correction.count(),0);
   await selectReview();await mutate(approver,'Approve',`/api/timesheets/${headerId}/status`,'PATCH');assert.deepEqual(await snapshots(),two);await immutable();
   const decisions=(await pool.query('select w.sequence,d.status,d.reason,d.actor_id from work_submission_decisions d join work_submission_evidence w on w.id=d.submission_id where w.timesheet_id=$1 order by w.sequence',[headerId])).rows;assert.deepEqual(decisions.map(d=>[d.sequence,d.status,d.actor_id]),[[1,'Rejected',identities.manager.id],[2,'Approved',identities.manager.id]]);assert.equal(decisions[0].reason,reason);
   await worker.getByRole('button',{name:'Reload work',exact:true}).click();await worker.getByText('This week is approved. Hours are read-only.',{exact:true}).waitFor();const history=worker.getByRole('region',{name:'Retained work history',exact:true});await history.getByRole('button',{name:'Load retained history',exact:true}).click();await history.getByRole('article',{name:'Retained submission 1',exact:true}).waitFor();await history.getByText(`Comment: ${original}`,{exact:true}).waitFor();await history.getByText(`Comment: ${corrected}`,{exact:true}).waitFor();await history.getByText(new RegExp('Reason: '+reason)).waitFor();await history.getByRole('article',{name:'Retained submission 2',exact:true}).getByText(/^Approved /).waitFor();assert.equal(await worker.getByRole('button',{name:'Submit for Approval',exact:true}).count(),0);
   for (const sequence of [1,2]) {
     const submission=history.getByRole('article',{name:'Retained submission '+sequence,exact:true});
     await submission.getByText('No category recorded',{exact:true}).waitFor();
     assert.doesNotMatch(await submission.innerText(),/save and reload|legacy \/ unmapped/i);
   }
   const accepted=await workSnapshot(pool),future={...workerWrites.at(-1),week_ending:futureFriday,expected_write_token:null,entries:[{...workerWrites.at(-1).entries[0],work_date:addUtcDays(today,1)}]};const denied=await request('/api/timesheets',{method:'POST',identity:identities.reader,body:future});assert([400,422].includes(denied.status),JSON.stringify(denied.body));assert.deepEqual(await workSnapshot(pool),accepted);
   assert.deepEqual((await pool.query('select to_jsonb(t) value from timesheet_entries t where id=$1',[f.workId])).rows,legacyBefore);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(await worker.evaluate(()=>window.syntheticRoleExecuted),undefined);assert.equal(await approver.evaluate(()=>window.syntheticRoleExecuted),undefined);assert.deepEqual(workerWrites.map(w=>w.status),['Draft','Submitted','Submitted']);await workerContext.close();await approverContext.close();
  }finally{await browser?.close();await fixtureServer.close();}
 });
});
console.log('Named Employee daily save/reload and weekly UI submit -> distinct approver required-reason reject -> Employee correction/UI resubmit -> approval passed over real React/API/PostgreSQL; exact references/actors/immutable history, denied worker decisions/retained overwrites/future work and legacy preservation passed.');
