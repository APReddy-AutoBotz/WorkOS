import assert from 'node:assert/strict';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {withImportAuditJourney, journeyFixture as f} from './support/import-audit-journey.mjs';
import {seedScalarChanges, verifyScalarChanges, assertScalarCsv} from './support/audit-scalar-journey.mjs';

// This is deliberately not one of the mocked component fixtures. The actual
// index.html/App, services, API middleware, migrations and PostgreSQL run here.
// Only two short-lived signed test sessions are bootstrapped in browser storage.
await withImportAuditJourney(async ({pool, browserUrl, producerId, reviewerId, producer, reviewer}) => {
  const {chromium} = await import('playwright');
  const browser = await chromium.launch({headless: true});
  const contexts = [];
  const errors = [];
  const requests = [];
  const externalRequests = [];
  const downloads = [];
  const makeContext = async bootstrap => {
    const context = await browser.newContext({viewport: {width: 1280, height: 1000}});
    contexts.push(context);
    // Deny providers/external navigation, never fulfill or replace any API or
    // business response. Every permitted request reaches the actual application.
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== browserUrl) {
        externalRequests.push(`${url.protocol}//${url.host}`);
        await route.abort('blockedbyclient');
      } else await route.continue();
    });
    await context.addInitScript(data => {
      if (!sessionStorage.getItem('workos_api_token')) sessionStorage.setItem('workos_api_token', data.token);
      if (!sessionStorage.getItem('workos_session')) sessionStorage.setItem('workos_session', JSON.stringify(data.session));
      if (!sessionStorage.getItem('workos_organization_scope')) {
        sessionStorage.setItem('workos_organization_scope', JSON.stringify(data.scope));
      }
    }, bootstrap);
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    // A fresh local Vite dependency transform is setup work, not a business
    // response. Keep interaction assertions short while allowing cold startup.
    page.setDefaultNavigationTimeout(60_000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('download', download => downloads.push(download.suggestedFilename()));
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith('/api/')) requests.push({path, method: request.method()});
    });
    return page;
  };
  const savedState = async () => {
    const rows = await pool.query(`select
      (select coalesce(jsonb_agg(to_jsonb(p) order by p.id),'[]') from projects p) as projects,
      (select coalesce(jsonb_agg(to_jsonb(l) order by l.id),'[]') from import_export_logs l) as batches,
      (select coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]') from audit_logs a) as audits,
      (select coalesce(jsonb_agg(to_jsonb(i) order by i.batch_id),'[]') from import_export_idempotency i) as operations,
      (select count(*)::int from user_permission_grants) as grants`);
    return rows.rows[0];
  };
  const operationResponse = page => page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/v1/imports/projects/apply' && response.request().method() === 'POST');
  const history = page => page.getByRole('region', {name: 'Import / Export History'});
  const inspectSavedHistory = async (page, expected) => {
    await page.waitForLoadState('networkidle');
    const panel = history(page);
    await panel.getByText('2 recent operations in this workspace.', {exact: true}).waitFor();
    const items = panel.locator('li').filter({hasText: f.fileName});
    assert.equal(await items.count(), 2);
    for (const entry of expected) {
      const item = items.filter({hasText: `Import · ${entry.status} · 1/1 valid`});
      assert.equal(await item.count(), 1);
      await item.locator('summary').click();
      await item.getByText(entry.id, {exact: true}).waitFor();
      assert.ok((await item.innerText()).includes('project-master/1'));
      assert.ok((await item.innerText()).includes(`Server-side dry run\n${entry.dryRun ? 'Yes' : 'No'}`));
      assert.ok((await item.innerText()).includes(f.producerUsername));
    }
  };
  const references = response => ({correlationId: response.headers()['x-correlation-id'], operationId: response.headers()['x-operation-id']});
  try {
    assert.notEqual(producerId, reviewerId);
    assert.notEqual(producer.session.userName, reviewer.session.userName);
    const producerPage = await makeContext(producer);
    await producerPage.goto(`${browserUrl}/import-export`);
    const importHeading = producerPage.getByRole('heading', {name: 'Import / Export', exact: true});
    const connectionFailure = producerPage.getByText('Backend API is required because demo fallback is disabled.', {exact:true});
    await importHeading.or(connectionFailure).waitFor();
    if (await connectionFailure.isVisible()) {
      await producerPage.getByRole('button', {name:'Try again', exact:true}).click();
    }
    await importHeading.waitFor();
    await producerPage.getByTestId('organization-scope-selected').waitFor();
    await history(producerPage).getByText('No bulk data operations have been run yet in this workspace.', {exact: true}).waitFor();
    await producerPage.waitForLoadState('networkidle');
    const csv = [
      'projectCode,name,clientId,client,managerId,startDate,endDate,status,billable,projectType,country,notes',
      [f.projectCode, f.projectName, f.clientId, f.clientName, f.managerEmployeeId,
        '2026-01-01', '2026-12-31', 'Active', 'true', 'Delivery', 'US', 'Synthetic end-to-end provenance'].join(','),
    ].join('\n');
    const channel = producerPage.locator('div.bg-white.border.rounded-2xl').filter({has: producerPage.getByRole('heading', {name: 'Project Master', exact: true})});
    assert.equal(await channel.count(), 1, 'select only the Project Master channel, not the outer real AppLayout');
    const [dryRunResponse] = await Promise.all([operationResponse(producerPage),
      channel.locator('input[type="file"]').setInputFiles({name: f.fileName, mimeType: 'text/csv', buffer: Buffer.from(csv)})]);
    assert.equal(dryRunResponse.status(), 200);
    const dryRun = await dryRunResponse.json();
    assert.deepEqual({status: dryRun.status, validRows: dryRun.validRows, errorRows: dryRun.errorRows},
      {status: 'Dry Run', validRows: 1, errorRows: 0});
    const dryRunReferences = references(dryRunResponse);
    assert.ok(dryRunReferences.correlationId && dryRunReferences.operationId);
    const dryState = await savedState();
    assert.deepEqual(dryState.projects, [], 'validation must not create a project');
    assert.equal(dryState.batches.length, 1);
    assert.equal(dryState.batches[0].dry_run, true);
    assert.equal(dryState.audits.length, 1);
    assert.equal(dryState.audits[0].entity_type, 'ImportBatch');
    assert.equal(dryState.audits[0].entity_id, dryRun.log.id);
    assert.equal(dryState.audits[0].import_batch_id, dryRun.log.id);
    assert.equal(dryState.audits[0].import_processing_result, 'Dry Run');
    assert.equal(dryState.audits[0].source_identifier, null, 'dry-run batch must not invent a row source identifier');
    assert.equal(dryState.audits[0].correlation_id, dryRunReferences.correlationId);
    assert.equal(dryState.audits[0].operation_id, dryRunReferences.operationId);
    const applyButton = producerPage.getByRole('button', {name: 'Apply Valid Rows', exact: true});
    await applyButton.waitFor();
    const [applyResponse] = await Promise.all([operationResponse(producerPage), applyButton.click()]);
    assert.equal(applyResponse.status(), 200);
    const applied = await applyResponse.json();
    assert.deepEqual({status: applied.status, validRows: applied.validRows, errorRows: applied.errorRows},
      {status: 'Success', validRows: 1, errorRows: 0});
    assert.notEqual(applied.log.id, dryRun.log.id);
    const applyReferences = references(applyResponse);
    assert.ok(applyReferences.correlationId && applyReferences.operationId);
    assert.notEqual(applyReferences.correlationId, dryRunReferences.correlationId);
    assert.notEqual(applyReferences.operationId, dryRunReferences.operationId);
    const appliedState = await savedState();
    assert.equal(appliedState.projects.length, 1);
    const project = appliedState.projects[0];
    assert.equal(project.project_code, f.projectCode);
    assert.equal(project.name, f.projectName);
    assert.equal(project.client_id, f.clientId);
    assert.equal(project.manager_id, f.managerId);
    assert.equal(project.organization_id, f.organizationId);
    assert.equal(project.legal_entity_id, f.legalEntityId);
    assert.equal(appliedState.batches.length, 2);
    assert.equal(appliedState.operations.length, 2);
    assert.equal(appliedState.audits.length, 3);
    const batchAudit = appliedState.audits.find(row => row.action === 'Record Import Batch Outcome');
    assert.ok(batchAudit);
    assert.equal(batchAudit.entity_id, applied.log.id);
    assert.equal(batchAudit.old_value, null);
    assert.deepEqual(batchAudit.new_value,{channel:'Project Master',schemaVersion:'project-master/1',
      status:'Success',totalRows:1,validRows:1,errorRows:0});
    const projectAudit = appliedState.audits.find(row => row.entity_type === 'Project');
    assert.ok(projectAudit, 'successful apply must persist a real project audit');
    assert.equal(projectAudit.entity_id, project.id);
    assert.equal(projectAudit.user_id, producerId);
    assert.equal(projectAudit.user_name, f.producerUsername);
    assert.equal(projectAudit.user_role, 'Admin');
    assert.equal(projectAudit.active_role, 'Admin');
    assert.equal(projectAudit.source, 'Project Master CSV');
    assert.equal(projectAudit.source_identifier, f.projectCode);
    assert.equal(projectAudit.import_batch_id, applied.log.id);
    assert.equal(projectAudit.import_processing_result, 'Success');
    assert.equal(projectAudit.correlation_id, applyReferences.correlationId);
    assert.equal(projectAudit.operation_id, applyReferences.operationId);
    assert.equal(projectAudit.old_value, null);
    assert.equal(projectAudit.new_value.project_code, f.projectCode);
    for (const batch of appliedState.batches) {
      assert.equal(batch.user_name, f.producerUsername);
      assert.equal(batch.organization_id, f.organizationId);
      assert.equal(batch.legal_entity_id, f.legalEntityId);
      assert.equal(batch.schema_version, 'project-master/1');
    }
    for (const audit of appliedState.audits) {
      assert.equal(audit.user_id, producerId);
      assert.equal(audit.user_name, f.producerUsername);
      assert.equal(audit.user_role, 'Admin');
      assert.equal(audit.active_role, 'Admin');
      assert.equal(audit.source, 'Project Master CSV');
      assert.equal(audit.organization_id, f.organizationId);
      assert.equal(audit.legal_entity_id, f.legalEntityId);
      assert.ok(audit.created_at);
    }
    assert.equal(appliedState.grants, 0);
    const expectedHistory = [{id: dryRun.log.id, status: 'Dry Run', dryRun: true},
      {id: applied.log.id, status: 'Success', dryRun: false}];
    await inspectSavedHistory(producerPage, expectedHistory);
    await producerPage.reload();
    await inspectSavedHistory(producerPage, expectedHistory);
    console.log('PASS actual Import/Export CSV validate/apply/reload; PostgreSQL dry-run, project, batch, audit and operation witnesses.');

    // Freeze the mutation evidence before an independent named reviewer opens
    // the real Audit Trail. Reads, reload, details and scope changes must not
    // modify any business/audit/import/idempotency evidence or add user grants.
    const mutationRequests = requests.filter(request => !['GET', 'HEAD', 'OPTIONS'].includes(request.method));
    assert.deepEqual(mutationRequests, [
      {path: '/api/v1/imports/projects/apply', method: 'POST'},
      {path: '/api/v1/imports/projects/apply', method: 'POST'},
    ]);
    const requestCountBeforeReview = requests.length;
    const reviewerPage = await makeContext(reviewer);
    const [auditRead] = await Promise.all([reviewerPage.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/audit-logs' && response.status() === 200),
      reviewerPage.goto(`${browserUrl}/audit-trail`)]);
    await reviewerPage.getByRole('heading', {name: 'Audit Trail', exact: true}).waitFor();
    await reviewerPage.waitForLoadState('networkidle');
    const auditRows = await auditRead.json();
    assert.equal(auditRows.length, 3);
    const readReferences = references(auditRead);
    assert.ok(readReferences.correlationId, 'later GET has its own request trace');
    assert.equal(readReferences.operationId, undefined, 'a later read must not invent a mutation operation reference');
    assert.notEqual(readReferences.correlationId, applyReferences.correlationId);
    assert.notEqual(readReferences.correlationId, dryRunReferences.correlationId);
    assert.equal(auditRows.find(row => row.id === projectAudit.id).user_id, producerId);
    assert.equal(await reviewerPage.evaluate(() => JSON.parse(sessionStorage.getItem('workos_session')).userName), f.reviewerUsername);
    const inspectAudit = async (row, savedReferences, batchId, sourceIdentifier, result, source='Project Master CSV') => {
      await reviewerPage.getByRole('button', {name: `View audit entry ${row.id}`, exact: true}).click();
      const provenance = reviewerPage.getByRole('region', {name: 'Recorded audit provenance'});
      await provenance.waitFor();
      const expected = {
        'Recorded source': source, 'Recorded active role': 'Admin',
        'Saved correlation reference': savedReferences.correlationId,
        'Saved operation reference': savedReferences.operationId, 'Import batch reference': batchId,
        'Source identifier': sourceIdentifier || 'Not recorded or unavailable', 'Recorded processing result': result,
      };
      for (const [label, value] of Object.entries(expected)) {
        const item = provenance.locator('dt').filter({hasText: label}).locator('..');
        assert.equal(await item.locator('dd').innerText(), value);
      }
      assert.equal((await provenance.innerText()).includes(readReferences.correlationId), false,
        'saved provenance must not be backfilled from the later GET trace');
      const panel = reviewerPage.locator('div.fixed.top-0.right-0');
      assert.ok((await panel.innerText()).includes(f.producerUsername));
      assert.equal((await panel.innerText()).includes(f.reviewerUsername), false,
        'recorded producer is not the current reviewer');
      await panel.getByRole('button').first().click();
      await reviewerPage.getByRole('heading', {name: 'Governance Review'}).waitFor({state: 'hidden'});
    };
    await inspectAudit(projectAudit, applyReferences, applied.log.id, f.projectCode, 'Success');
    await inspectAudit(batchAudit, applyReferences, applied.log.id, null, 'Success');
    await inspectAudit(dryState.audits[0], dryRunReferences, dryRun.log.id, null, 'Dry Run');
    await reviewerPage.reload();
    await reviewerPage.waitForLoadState('networkidle');
    await reviewerPage.getByRole('button', {name: `View audit entry ${projectAudit.id}`, exact: true}).waitFor();

    // Existing actual context control selects a second authorized legal entity,
    // in the same organization. It must expose neither tenant's import/audit row.
    await Promise.all([reviewerPage.waitForNavigation({waitUntil: 'networkidle'}),
      reviewerPage.getByRole('combobox', {name: 'Organization context'}).selectOption(`${f.organizationId}:${f.otherLegalEntityId}`)]);
    const otherAudit = await reviewerPage.evaluate(async () => {
      const scope = JSON.parse(sessionStorage.getItem('workos_organization_scope'));
      const response = await fetch('/api/audit-logs', {headers: {
        Authorization: `Bearer ${sessionStorage.getItem('workos_api_token')}`,
        'X-Organization-Id': scope.organizationId, 'X-Legal-Entity-Id': scope.legalEntityId,
      }});
      return {status: response.status, rows: await response.json(), scope};
    });
    assert.equal(otherAudit.status, 200);
    assert.equal(otherAudit.scope.legalEntityId, f.otherLegalEntityId);
    assert.deepEqual(otherAudit.rows, []);
    await reviewerPage.getByText('No audit records were returned for the selected organization and legal entity.', {exact: true}).waitFor();
    assert.equal(await reviewerPage.getByRole('button', {name: `View audit entry ${projectAudit.id}`, exact: true}).count(), 0);
    assert.equal(await reviewerPage.getByRole('region', {name: 'Recorded audit provenance'}).count(), 0);
    await reviewerPage.goto(`${browserUrl}/import-export`);
    await reviewerPage.waitForLoadState('networkidle');
    await history(reviewerPage).getByText('No bulk data operations have been run yet in this workspace.', {exact: true}).waitFor();
    assert.equal((await history(reviewerPage).innerText()).includes(f.fileName), false);
    // Producer lacks this legal-entity assignment altogether. Exercise the real
    // middleware, not role removal, and do not mutate any identity/permission.
    const denied = await producerPage.evaluate(async ({organizationId, legalEntityId}) => {
      const headers = {Authorization: `Bearer ${sessionStorage.getItem('workos_api_token')}`,
        'X-Organization-Id': organizationId, 'X-Legal-Entity-Id': legalEntityId};
      const results = [];
      for (const path of ['/api/audit-logs', '/api/import-export-logs']) {
        const response = await fetch(path, {headers});
        results.push({status: response.status, text: await response.text()});
      }
      return results;
    }, {organizationId: f.organizationId, legalEntityId: f.otherLegalEntityId});
    assert.ok(denied.every(result => result.status === 403));
    assert.ok(denied.every(result => !result.text.includes(f.projectCode) && !result.text.includes(applied.log.id)
      && !result.text.includes(f.fileName)));
    assert.deepEqual(requests.slice(requestCountBeforeReview).filter(request => !['GET', 'HEAD', 'OPTIONS'].includes(request.method)), [],
      'inspection and negative scope checks must issue no mutation request');
    assert.deepEqual(await savedState(), appliedState, 'inspection must not change retained mutation evidence');
    const secondId = 'synthetic-client-match-two';
    const secondName = 'Synthetic Client Match Two';
    await pool.query(`insert into clients(id,name,industry,status,organization_id,legal_entity_id)
      values ($1,$2,'Services','Active',$3,$4)`, [secondId, secondName, f.organizationId, f.legalEntityId]);
    const readMatchedClients = async () => (await pool.query('select * from clients where id=any($1::text[]) order by id',
      [[f.clientId, secondId]])).rows;
    const clients = await readMatchedClients();
    await producerPage.goto(`${browserUrl}/import-export`);
    await producerPage.getByTestId('organization-scope-selected').waitFor();
    await history(producerPage).getByText(f.fileName, {exact:true}).first().waitFor();
    await producerPage.waitForLoadState('networkidle');
    const clientChannel = producerPage.locator('div.bg-white.border.rounded-2xl').filter({
      has: producerPage.getByRole('heading', {name:'Client Master', exact:true}),
    });
    const csvRows = [
      'id,name,industry,accountOwnerId,countryDirectorIds,status',
      [f.clientId, secondName, 'Changed', '', '', 'Active'].join(','),
      ',Synthetic Independent Import,Services,,,Active',
    ];
    const clientResult = () => producerPage.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/v1/imports/clients/apply' && response.request().method() === 'POST');
    const [preview] = await Promise.all([clientResult(), clientChannel.locator('input[type=file]').setInputFiles({
      name:'synthetic-client-match.csv', mimeType:'text/csv', buffer:Buffer.from(csvRows.join('\n')),
    })]);
    assert.equal((await preview.json()).errorRows, 1);
    await producerPage.getByText('Server dry run complete for synthetic-client-match.csv: 1/2 rows are valid. Review saved errors before applying.', {exact:true}).waitFor();
    const [confirmed] = await Promise.all([clientResult(), producerPage.getByRole('button', {name:'Apply Valid Rows', exact:true}).click()]);
    const partial = await confirmed.json();
    assert.equal(partial.status, 'Partial');
    assert.equal(partial.validRows, 1);
    assert.equal(partial.errors[0].sourceIdentifier, f.clientId);
    assert.deepEqual(await readMatchedClients(), clients);
    const inactiveCsv = [
      csvRows[0],
      [f.clientId,f.clientName,'Services','','','Inactive'].join(','),
      ',Synthetic Independent Deactivation Batch,Services,,director-journey,Active',
    ].join('\n');
    const [dependencyPreview] = await Promise.all([clientResult(),clientChannel.locator('input[type=file]').setInputFiles({
      name:'synthetic-client-deactivation.csv',mimeType:'text/csv',buffer:Buffer.from(inactiveCsv),
    })]);
    const previewBody = await dependencyPreview.json();
    assert.equal(previewBody.validRows,1);
    assert.equal(previewBody.errors[0].field,'status');
    assert.equal(previewBody.errors[0].sourceIdentifier,f.clientId);
    await producerPage.getByText('Server dry run complete for synthetic-client-deactivation.csv: 1/2 rows are valid. Review saved errors before applying.',{exact:true}).waitFor();
    const [dependencyApply] = await Promise.all([clientResult(),producerPage.getByRole('button',{name:'Apply Valid Rows',exact:true}).click()]);
    const dependencyBatch = await dependencyApply.json();
    assert.equal(dependencyBatch.status,'Partial');
    assert.equal(dependencyBatch.validRows,1);
    assert.match(dependencyBatch.errors[0].message,/active projects/i);
    const appliedOwner = await pool.query("select old_value,new_value from audit_logs where import_batch_id=$1 and action='Import Create Client'",[dependencyBatch.log.id]);
    assert.equal(appliedOwner.rowCount,1);
    assert.equal(appliedOwner.rows[0].old_value,null);
    assert.deepEqual(appliedOwner.rows[0].new_value.country_director_ids,['director-journey']);
    assert.deepEqual(await readMatchedClients(),clients);
    assert.deepEqual(downloads, [], 'inspection and imports did not download a file');

    const scalarChanges = await seedScalarChanges(pool, producerId, f);
    const changeIds = scalarChanges.map(row=>row.id);
    await producerPage.goto(`${browserUrl}/audit-trail`);
    const sheet = producerPage.getByRole('button',{name:'Export Logs',exact:true});
    await verifyScalarChanges(producerPage, scalarChanges);
    await producerPage.getByRole('button',{name:`View audit entry ${projectAudit.id}`,exact:true}).waitFor();
    await producerPage.getByPlaceholder('Filter by user or target action...').fill(projectAudit.entity_id);
    const endpoint = '/api/v1/audit-logs/export';
    const legacyEndpoint = '/api/audit-logs/export';
    const exportResponse = () => producerPage.waitForResponse(response =>
      new URL(response.url()).pathname === endpoint && response.request().method() === 'POST');
    const assertExport = async button => {
      const [response,file] = await Promise.all([exportResponse(),producerPage.waitForEvent('download'),button.click()]);
      assert.equal(response.status(),200);
      assert.equal(response.headers()['cache-control'],'no-store');
      assert.deepEqual(response.request().postDataJSON(),{rowIds:[projectAudit.id]});
      const body = await response.json();
      const chunks = [];
      for await (const chunk of await file.createReadStream()) chunks.push(chunk);
      const csv = Buffer.concat(chunks).toString('utf8');
      assert.equal(csv,body.csv);
      assert.equal(body.recordCount,1);
      assert.equal(body.sha256,createHash('sha256').update(csv).digest('hex'));
      assert.equal(file.suggestedFilename(),body.fileName);
      assert.match(csv,/^"timestamp","user","role","module","action","target","oldValue","newValue","details"/);
      assert(csv.includes(projectAudit.entity_id));
      const {operationId} = references(response);
      const receipt = (await pool.query("select * from audit_logs where action='Export Audit History' and entity_id=$1",[operationId])).rows[0];
      assert.equal(receipt.user_id,producerId);
      assert.equal(receipt.active_role,'Admin');
      assert.equal(receipt.source,'Web');
      assert.equal(receipt.organization_id,f.organizationId);
      assert.equal(receipt.legal_entity_id,f.legalEntityId);
      assert.deepEqual(receipt.new_value,{rowIds:[projectAudit.id],generatedAt:body.generatedAt,
        recordCount:1,fileName:body.fileName,sha256:body.sha256,bytes:Buffer.byteLength(csv)});
    };
    await assertExport(sheet);
    await producerPage.getByRole('button',{name:`View audit entry ${projectAudit.id}`,exact:true}).click();
    await assertExport(producerPage.getByRole('button',{name:'Report',exact:true}));
    await producerPage.locator('div.fixed.top-0.right-0').getByRole('button').first().click();

    const postAudit = (data, legalEntityId=f.legalEntityId, identity=producer, path=endpoint) => fetch(browserUrl+path, {
      method:'POST',headers:{Authorization:`Bearer ${identity.token}`, 'Content-Type':'application/json',
        'X-Organization-Id':f.organizationId,'X-Legal-Entity-Id':legalEntityId},body:JSON.stringify(data),
    });
    for (const data of [{rowIds:[]},{rowIds:[projectAudit.id,projectAudit.id.toUpperCase()]},
      {rowIds:[projectAudit.id],organizationId:'untrusted'}]) assert.equal((await postAudit(data)).status,400);
    const stale = await postAudit({rowIds:[projectAudit.id,randomUUID()]});
    assert.equal(stale.status,409);
    assert.equal((await stale.text()).includes(projectAudit.entity_id),false);
    assert.equal((await postAudit({rowIds:[projectAudit.id]},f.otherLegalEntityId,reviewer)).status,409);
    assert.equal((await postAudit({rowIds:[projectAudit.id]},f.otherLegalEntityId)).status,403);

    const safetyRowId = randomUUID();
    const historicalAction = randomUUID();
    await pool.query(`insert into audit_logs(id,user_id,user_name,user_role,active_role,source,module,action,details,reason,
      new_value,organization_id,legal_entity_id)
      values($1,$2,'=synthetic literal','Admin','Admin','Web','Fixture','Inspect',
      $3,$4,$5,$6,$7)`,[safetyRowId,producerId,`/teams/actions/${historicalAction}`,`Inspect ${historicalAction}`,
      {provider_upn:'not-exported@example.test',status:'Linked'},f.organizationId,f.legalEntityId]);
    assert.equal((await postAudit({rowIds:changeIds},f.otherLegalEntityId,reviewer)).status,409);
    const safetyExport = await postAudit({rowIds:[safetyRowId,...changeIds]});
    assert.equal(safetyExport.status,200);
    const safetyCsv = (await safetyExport.json()).csv;
    assertScalarCsv(safetyCsv, scalarChanges);
    assert(safetyCsv.includes('"\'=synthetic literal"'));
    assert(safetyCsv.includes('[redacted action URL]'));
    assert(safetyCsv.includes('Inspect [redacted action token]'));
    assert(!safetyCsv.includes(historicalAction));
    assert(!safetyCsv.includes('not-exported@example.test'));

    const assertTraceability = async button => {
      const [response,file] = await Promise.all([exportResponse(),producerPage.waitForEvent('download'),button.click()]);
      assert.equal(response.status(),200);
      assert.deepEqual(response.request().postDataJSON(),{mode:'traceability'});
      const body = await response.json();
      const chunks = [];
      for await (const chunk of await file.createReadStream()) chunks.push(chunk);
      assert.equal(Buffer.concat(chunks).toString('utf8'),body.csv);
      assert.match(body.csv,/^"id","userId","userName","userRole","activeRole","source","correlationId"/);
      assert(body.csv.includes(projectAudit.id));
      assertScalarCsv(body.csv, scalarChanges);
      assert(body.csv.includes('Inspect [redacted action token]'));
      assert(!body.csv.includes(historicalAction));
      assert(!body.csv.includes('not-exported@example.test'));
      const receipt = (await pool.query("select new_value from audit_logs where action='Export Audit History' and entity_id=$1",
        [references(response).operationId])).rows[0].new_value;
      const history = (await pool.query('select * from import_export_logs where id=$1',[receipt.historyId])).rows[0];
      assert.equal(history.channel,'Full Traceability Audit');
      assert.equal(history.legal_entity_id,f.legalEntityId);
      assert.equal(history.total_rows,body.recordCount);
      assert.equal(history.file_name,file.suggestedFilename());
      assert.equal(receipt.sha256,createHash('sha256').update(body.csv).digest('hex'));
    };
    await producerPage.goto(browserUrl+'/reports/center');
    const report = producerPage.getByRole('region',{name:'Available reports'});
    await assertTraceability(report.getByRole('button',{name:'Download Full Traceability Audit CSV',exact:true}));
    const activation=await fetch(browserUrl+'/api/organization-setup/module-releases/entra',{
      method:'PUT',headers:{Authorization:`Bearer ${producer.token}`,'Content-Type':'application/json',
        'X-Organization-Id':f.organizationId,'X-Legal-Entity-Id':f.legalEntityId},
      body:JSON.stringify({enabled:true,expectedRevision:0,evidence:'Synthetic worker binding review'}),
    });
    assert.equal(activation.status,201);
    await producerPage.goto(browserUrl+'/import-export');
    await producerPage.getByRole('button',{name:'Data Exports',exact:true}).click();
    await assertTraceability(producerPage.getByTitle('Download Full Traceability Audit'));

    const postLegacyAudit=(command,legalEntityId=f.legalEntityId,identity=producer)=>
      postAudit(command,legalEntityId,identity,legacyEndpoint);
    for (const command of [{rowIds:[projectAudit.id]},{mode:'traceability'}]) {
      const response=await postLegacyAudit(command);
      assert.equal(response.status,200);
      assert.equal(response.headers.get('cache-control'),'no-store');
      const body=await response.json();
      const op=response.headers.get('x-operation-id');
      const correlation=response.headers.get('x-correlation-id');
      assert.ok(op && correlation);
      assert.equal(body.sha256,createHash('sha256').update(body.csv).digest('hex'));
      assert.ok(body.csv.includes(command.rowIds?projectAudit.entity_id:projectAudit.id));
      const {rows:[receipt]}=await pool.query(
        "select * from audit_logs where action='Export Audit History' and entity_id=$1",[op]);
      assert.deepEqual([receipt.user_id,receipt.active_role,receipt.source,receipt.organization_id,
        receipt.legal_entity_id,receipt.operation_id,receipt.correlation_id],
      [producerId,'Admin','Web',f.organizationId,f.legalEntityId,op,correlation]);
      const {historyId,rowIds,...artifact}=receipt.new_value;
      assert.deepEqual(artifact,{fileName:body.fileName,generatedAt:body.generatedAt,recordCount:body.recordCount,
        sha256:body.sha256,bytes:Buffer.byteLength(body.csv)});
      if (command.rowIds) {
        assert.deepEqual(rowIds,command.rowIds);
        assert.equal(historyId,undefined);
      } else {
        assert.equal(rowIds.length,body.recordCount);
        assert.ok(rowIds.includes(projectAudit.id));
        const {rows:[history]}=await pool.query('select * from import_export_logs where id=$1',[historyId]);
        assert.deepEqual([history.organization_id,history.legal_entity_id,history.total_rows,history.file_name],
          [f.organizationId,f.legalEntityId,body.recordCount,body.fileName]);
      }
    }
    assert.equal((await postLegacyAudit({rowIds:[projectAudit.id]},f.otherLegalEntityId,reviewer)).status,409);
    await producerPage.goto(browserUrl+'/audit-trail');
    await producerPage.getByRole('button',{name:`View audit entry ${projectAudit.id}`,exact:true}).waitFor();

    await pool.query("alter table audit_logs add constraint synthetic_refuse_audit_csv check(action<>'Export Audit History') not valid");
    try {
      const [failed] = await Promise.all([exportResponse(),sheet.click()]);
      assert.equal(failed.status(),503);
      assert.equal((await failed.text()).includes(projectAudit.entity_id),false);
      await producerPage.getByRole('alert').filter({hasText:'The audit export could not be confirmed'}).waitFor();
      assert.equal((await postAudit({mode:'traceability'})).status,503);
      const legacyFailed=await postLegacyAudit({mode:'traceability'});
      assert.equal(legacyFailed.status,503);
      assert.equal(Object.hasOwn(await legacyFailed.json(),'csv'),false);
      assert.equal((await pool.query("select count(*)::int as n from import_export_logs where channel='Full Traceability Audit'")).rows[0].n,3);
    } finally {
      await pool.query('alter table audit_logs drop constraint synthetic_refuse_audit_csv');
    }
    await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='reports.export'");
    const deniedExport = await postAudit({rowIds:[projectAudit.id]});
    assert.equal(deniedExport.status,403);
    assert.equal((await postLegacyAudit({rowIds:[projectAudit.id]})).status,403);
    const currentIdentity = await fetch(browserUrl+'/api/auth/me',{headers:{Authorization:`Bearer ${producer.token}`}});
    assert.equal(currentIdentity.status,200);
    const {permissions} = await currentIdentity.json();
    assert(permissions.includes('audit.view') && !permissions.includes('reports.export'));
    await producerPage.evaluate(currentPermissions=>{
      const session = JSON.parse(sessionStorage.getItem('workos_session'));
      sessionStorage.setItem('workos_session',JSON.stringify({...session,permissions:currentPermissions}));
    },permissions);
    await producerPage.reload();
    await producerPage.getByRole('button',{name:`View audit entry ${projectAudit.id}`,exact:true}).waitFor();
    assert.equal(await sheet.isDisabled(),true);
    await producerPage.getByRole('button',{name:`View audit entry ${projectAudit.id}`,exact:true}).click();
    await producerPage.getByRole('heading',{name:'Governance Review',exact:true}).waitFor();
    assert.equal(await producerPage.getByRole('button',{name:'Report',exact:true}).isDisabled(),true);
    assert.equal((await pool.query("select count(*)::int as n from audit_logs where action='Export Audit History'")).rows[0].n,7);
    const [employeeWorkspace] = await Promise.all([
      producerPage.waitForResponse(r=>new URL(r.url()).pathname==='/api/import-export-logs'
        && r.request().headers()['x-legal-entity-id']===f.legalEntityId),
      producerPage.goto(browserUrl+'/import-export'),
    ]);
    assert.equal(employeeWorkspace.status(),200);
    await producerPage.getByTestId('organization-scope-selected').waitFor();
    await producerPage.waitForLoadState('networkidle');
    const employees=producerPage.locator('div.bg-white.border.rounded-2xl').filter({has:producerPage.getByText(/^Bulk onboard or update /)});
    await employees.waitFor();
    const header=(await readFile(new URL('../templates/import/employees-template.csv',import.meta.url),'utf8')).trim().split(/\r?\n/)[0];
    const worker={employeeId:'SYN-PROVISION-UI',name:'Synthetic onboarding worker',email:'onboarding@example.test',
      designation:'Analyst',department:'Delivery',country:'US',primaryCountryDirectorId:'director-journey',status:'Active',
      initialPassword:randomBytes(24).toString('base64url')+'Aa!9',entraObjectId:'synthetic-journey-worker-binding'};
    const employeeCsv=header+'\n'+header.split(',').map(field=>worker[field]??'').join(',')+'\n';
    const employeeReply=()=>producerPage.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/imports/employees/apply' && r.request().method()==='POST');
    const [check]=await Promise.all([employeeReply(),employees.locator('input[type=file]').setInputFiles({
      name:'synthetic-onboarding.csv',mimeType:'text/csv',buffer:Buffer.from(employeeCsv)})]);
    assert.equal(check.status(),200);
    assert.equal((await check.json()).validRows,1);
    const [provision]=await Promise.all([employeeReply(),producerPage.getByRole('button',{name:'Apply Valid Rows',exact:true}).click()]);
    assert.equal(provision.status(),200);
    const batch=await provision.json();
    assert.equal(batch.validRows,1);
    const {rows:accessRows}=await pool.query(`select id,old_value,new_value from audit_logs where action='Synchronize Worker Account Access'
      and operation_id=$1 and import_batch_id=$2`,[references(provision).operationId,batch.log.id]);
    assert.equal(accessRows.length,1);
    assert.equal(accessRows[0].old_value,null);
    assert.equal(accessRows[0].new_value.scope_active,true);
    const {rows:bindingRows}=await pool.query(`select id from audit_logs where action='Set Worker Identity Binding'
      and operation_id=$1 and import_batch_id=$2`,[references(provision).operationId,batch.log.id]);
    assert.equal(bindingRows.length,1);
    const {rows:roleRows}=await pool.query(`select id,old_value,new_value from audit_logs where action='Assign User Roles'
      and operation_id=$1 and import_batch_id=$2`,[references(provision).operationId,batch.log.id]);
    assert.equal(roleRows.length,1);
    assert.deepEqual([roleRows[0].old_value,roleRows[0].new_value],[{roles:[]},{roles:['Employee']}]);
    const [otherHistory]=await Promise.all([reviewerPage.waitForResponse(r=>new URL(r.url()).pathname==='/api/audit-logs'),
      reviewerPage.goto(browserUrl+'/audit-trail')]);
    assert.equal(otherHistory.status(),200);
    assert.equal(otherHistory.request().headers()['x-legal-entity-id'],f.otherLegalEntityId);
    assert.equal((await otherHistory.json()).some(row=>[accessRows[0].id,bindingRows[0].id,roleRows[0].id].includes(row.id)),false);
    await Promise.all([reviewerPage.waitForNavigation({waitUntil:'networkidle'}),
      reviewerPage.getByRole('combobox',{name:'Organization context'}).selectOption(f.organizationId+':'+f.legalEntityId)]);
    await inspectAudit(accessRows[0],references(provision),batch.log.id,worker.employeeId,'Success','Employee Master CSV');
    await inspectAudit(bindingRows[0],references(provision),batch.log.id,worker.employeeId,'Success','Employee Master CSV');
    await inspectAudit(roleRows[0],references(provision),batch.log.id,worker.employeeId,'Success','Employee Master CSV');
    assert.deepEqual(externalRequests, [], 'no provider, credential or external-data request');
    assert.equal(downloads.length,4,'only the successful authorized UI exports may download');
    assert.deepEqual(errors, [], 'the real React journey must have no page errors');
    console.log('PASS server-authorized Audit Trail and Full Traceability CSV controls, scope and permission denial, formula neutralization, redaction and rollback.');
    console.log('PASS distinct named reviewer real Audit Trail saved producer/role/source/batch/project/trace provenance; dry-run versus success; other-legal exclusion, denied unassigned scope and zero inspection mutations.');
  } finally {
    try { await Promise.all(contexts.map(context => context.close())); } finally { await browser.close(); }
  }
});

console.log('Integrated import-to-audit PostgreSQL/browser acceptance journey passed. Synthetic sessions only, not production OIDC/UAT or full WOS-03B acceptance.');
