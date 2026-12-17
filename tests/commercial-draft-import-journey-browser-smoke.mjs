import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {toCsv} from '../shared/csv-records.mjs';
import {commercialDraftImportColumns, parseCommercialDraftCsv} from '../shared/commercial-draft-csv.mjs';
import {journeyFixture as f, withImportAuditJourney} from './support/import-audit-journey.mjs';
import {runMigrations} from '../server/migrate.mjs';
import {
  commercialFixture as upgradeFixture, migrateCommercialDatabase, seedCommercialIdentities, seedCommercialReferences,
  withCommercialDatabase, withCommercialMigrationsThrough,
} from './support/commercial-drafting-test.mjs';

const path = '/api/v1/imports/commercial-drafts/apply';
const privateTerms = 'Synthetic confidential billing terms, net 30\n"Billing milestone A"';
const contract = {
  recordType: 'contract', identifier: 'PILOT-FIXED-001', name: 'Synthetic fixed fee', model: 'fixed_fee',
  clientId: f.clientId, startsOn: '2026-01-01', endsOn: '2026-12-31', effectiveFrom: '2026-01-01',
  currency: 'USD', amount: '1200.2500', billingTerms: privateTerms, reason: 'Synthetic onboarding',
  terms: JSON.stringify({installments: [{dueOn: '2026-06-01', amount: '1200.2500'}]}),
};
const engagement = {
  recordType: 'engagement', identifier: 'PILOT-ENGAGEMENT-001', name: 'Synthetic commercial delivery', model: 'fixed_fee',
  clientId: f.clientId, ownerId: f.managerEmployeeId, contractNumber: contract.identifier, startsOn: '2026-02-01',
  endsOn: '2026-10-31', currency: 'USD', amount: '900.1250', reason: 'Synthetic onboarding',
};
const rows = [
  contract, engagement,
  {...engagement, identifier: 'PILOT-MISSING-TERMS', contractNumber: 'PILOT-UNKNOWN-CONTRACT'},
  {...contract, terms: ''},
  {...contract, identifier: 'PILOT-BAD-TERMS', terms: JSON.stringify({installments: [{dueOn: '2026-06-01', amount: '100.00'}]})},
];
const csv = toCsv(rows.map(row => Object.fromEntries(commercialDraftImportColumns.map(column => [column, row[column] ?? '']))));
assert.equal(parseCommercialDraftCsv('\uFEFF' + csv).rows[0].billingTerms, privateTerms);
assert.throws(() => parseCommercialDraftCsv(csv.replace(/^"recordType","identifier"/, '"identifier","identifier"')), /column/);
assert.throws(() => parseCommercialDraftCsv(csv + '\n"unclosed'), /quoted/);

await withImportAuditJourney(async ({pool, browserUrl, producer, producerId, reviewer, reviewerId}) => {
  const send = async (data, {
    token = producer.token, legalEntity = f.legalEntityId, key = randomUUID(), url = path,
  } = {}) => {
    const response = await fetch(browserUrl + url, {
      ...(data && {method: 'POST', body: JSON.stringify(data)}),
      headers: {
        Authorization: 'Bearer ' + token, 'X-Organization-Id': f.organizationId, 'X-Legal-Entity-Id': legalEntity,
        'Content-Type': 'application/json', ...(key && {'Idempotency-Key': key}),
      },
    });
    return {response, body: await response.json()};
  };
  const request = {schemaVersion: 'commercial-drafts/1', dryRun: true, rows};
  const prepareApply = async (sourceRows, options) => {
    const preview = await send({...request, rows: sourceRows}, options);
    assert.equal(preview.response.status, 200, JSON.stringify(preview.body));
    return {...request, dryRun: false, rows: sourceRows, previewBatchId: preview.body.log.id};
  };
  const totals = async () => (await pool.query("select " +
    "(select count(*)::int from commercial_contracts) contracts, " +
    "(select count(*)::int from commercial_contract_versions) versions, " +
    "(select count(*)::int from commercial_engagements) engagements, " +
    "(select count(*)::int from commercial_draft_events) events, " +
    "(select count(*)::int from billing_eligibility_events) eligibility")).rows[0];
  const baseline = await totals();
  const falseReceipt = await send({operation: 'Import', channel: ' commercial drafts ', fileName: 'synthetic.csv',
    status: 'Success', totalRows: 1, validRows: 1, errorRows: 0}, {url: '/api/v1/import-export-logs'});
  assert.equal(falseReceipt.response.status, 409);
  assert.equal(falseReceipt.body.error.code, 'COMMERCIAL_IMPORT_RECEIPT_REQUIRED');
  assert.equal((await send(request)).response.status, 403, 'import management alone cannot read or stage commercial terms');
  const grant = (actor, permission) => pool.query(
    'insert into user_permission_grants (user_id,permission_key) values ($1,$2)', [actor, permission]);
  await grant(producerId, 'commercial.contracts.view');
  assert.equal((await send(request)).response.status, 403, 'commercial read access cannot stage drafts');
  await grant(producerId, 'commercial.contracts.manage');
  for (const permission of ['commercial.contracts.view', 'commercial.contracts.manage']) await grant(reviewerId, permission);
  const identity = await send(null, {url: '/api/auth/me'});
  assert.equal(identity.response.status, 200);
  producer.session.permissions = identity.body.permissions;

  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage();
    await page.addInitScript(({token, session, scope}) => {
      sessionStorage.setItem('workos_api_token', token);
      sessionStorage.setItem('workos_session', JSON.stringify(session));
      sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
    }, producer);
    page.setDefaultNavigationTimeout(60_000);
    await page.goto(browserUrl + '/import-export');
    const heading = page.getByRole('heading', {name: 'Import / Export', exact: true});
    const connectionFailure = page.getByText('Backend API is required because demo fallback is disabled.', {exact: true});
    await heading.or(connectionFailure).waitFor();
    if (await connectionFailure.isVisible()) await page.getByRole('button', {name: 'Try again', exact: true}).click();
    await heading.waitFor();
    await page.getByTestId('organization-scope-selected').waitFor();
    await page.getByRole('region', {name: 'Import / Export History'})
      .getByText('No bulk data operations have been run yet in this workspace.', {exact: true}).waitFor();
    await page.waitForLoadState('networkidle');
    const channel = page.locator('div.bg-white.border.rounded-2xl').filter({
      has: page.getByRole('heading', {name: 'Commercial Drafts', exact: true}),
    });
    const received = () => page.waitForResponse(response => new URL(response.url()).pathname === path);
    const [preview] = await Promise.all([received(), channel.locator('input[type=file]').setInputFiles({
      name: 'synthetic-private-commercial.csv', mimeType: 'text/csv', buffer: Buffer.from(csv),
    })]);
    assert.equal(preview.status(), 200, await preview.text());
    const previewResult = await preview.json();
    assert.deepEqual([previewResult.status, previewResult.validRows, previewResult.errorRows], ['Dry Run', 2, 3]);
    assert.deepEqual(previewResult.errors.map(({rowNumber, code}) => [rowNumber, code]), [
      [4, 'COMMERCIAL_REFERENCE_NOT_FOUND'], [5, 'COMMERCIAL_DUPLICATE'], [6, 'COMMERCIAL_TERMS_INVALID'],
    ]);
    assert.deepEqual(await totals(), baseline, 'preview retains no commercial rows, domain events or billable evidence');
    assert.equal(previewResult.log.file_name, 'Commercial Drafts import.csv');

    const [applied] = await Promise.all([received(), page.getByRole('button', {name: 'Apply Valid Rows', exact: true}).click()]);
    assert.equal(applied.status(), 200, await applied.text());
    assert.deepEqual(applied.request().postDataJSON().rows, preview.request().postDataJSON().rows);
    assert.equal(applied.request().postDataJSON().previewBatchId, previewResult.log.id);
    const result = await applied.json();
    assert.deepEqual([result.status, result.validRows, result.errorRows], ['Partial', 2, 3]);
    assert.deepEqual(result.errors, previewResult.errors);
    const key = applied.request().headers()['idempotency-key'];
    const replay = await Promise.all([send(applied.request().postDataJSON(), {key}), send(applied.request().postDataJSON(), {key})]);
    for (const saved of replay) {
      assert.equal(saved.response.status, 200);
      assert.deepEqual(saved.body, {...result, replayed: true});
    }
    const changed = await send({...applied.request().postDataJSON(), rows: [{...contract, amount: '5.00'}]}, {key});
    assert.equal(changed.response.status, 409);
    assert.equal(changed.body.error.code, 'IDEMPOTENCY_KEY_REUSED');

    const stored = await pool.query(
      'select c.status contract_status,e.status engagement_status,c.client_id,e.owner_id,c.id contract_id,' +
      'e.contract_version_id,v.id terms_id,v.value::text,e.budget::text,v.billing_terms,v.installments ' +
      'from commercial_contracts c join commercial_engagements e on e.contract_id=c.id ' +
      'join commercial_contract_versions v on v.contract_id=c.id where c.number=$1 and e.code=$2',
    [contract.identifier, engagement.identifier]);
    assert.equal(stored.rowCount, 1);
    const saved = stored.rows[0];
    assert.deepEqual([saved.contract_status, saved.engagement_status, saved.client_id, saved.owner_id,
      saved.terms_id, saved.value, saved.budget, saved.billing_terms, saved.installments],
    ['Draft', 'Draft', f.clientId, f.managerId, saved.contract_version_id, '1200.2500', '900.1250',
      privateTerms, JSON.parse(contract.terms).installments]);
    assert.deepEqual(await totals(), {contracts: baseline.contracts+1, versions: baseline.versions+1,
      engagements: baseline.engagements+1, events: baseline.events+2, eligibility: baseline.eligibility});
    const op = applied.headers()['x-operation-id'];
    const {rows: events} = await pool.query(
      'select entity_type,source_identifier,source,actor_id,active_role,operation_id from commercial_draft_events where import_batch_id=$1 order by entity_type',
    [result.log.id]);
    assert.deepEqual(events.map(event => Object.values(event)), [
      ['Contract', contract.identifier, 'Commercial Drafts CSV', producerId, 'Admin', op],
      ['Engagement', engagement.identifier, 'Commercial Drafts CSV', producerId, 'Admin', op],
    ]);
    const {rows: audit} = await pool.query(
      'select action,source_identifier,new_value from audit_logs where import_batch_id=$1 order by action',
    [result.log.id]);
    assert.deepEqual(audit.map(row => [row.action, row.source_identifier]), [
      ['Create Draft', null], ['Create Draft', null], ['Record Import Batch Outcome', null],
    ]);
    assert.equal(audit.find(row => row.action === 'Record Import Batch Outcome').new_value.previewBatchId, previewResult.log.id);
    const history = await send(null, {url: '/api/import-export-logs'});
    assert.ok(history.body.some(row => row.id === result.log.id));
    for (const leaked of [contract.identifier, engagement.identifier, 'synthetic-private-commercial', privateTerms, '1200.2500']) {
      assert(!JSON.stringify([audit, history.body]).includes(leaked));
    }
    const other = {token: reviewer.token, legalEntity: f.otherLegalEntityId, key};
    const otherBatch = await send(request, other);
    assert.equal(otherBatch.response.status, 200);
    assert.equal(otherBatch.body.validRows, 0);
    assert.ok(!otherBatch.body.errors.some(error => error.code === 'COMMERCIAL_DUPLICATE'));
    const otherHistory = await send(null, {...other, url: '/api/import-export-logs'});
    assert.deepEqual(otherHistory.body.map(row => row.id), [otherBatch.body.log.id]);

    const changedWithoutReplay = await send({...applied.request().postDataJSON(), rows: [contract]});
    assert.equal(changedWithoutReplay.response.status, 409);
    assert.equal(changedWithoutReplay.body.error.code, 'COMMERCIAL_IMPORT_PREVIEW_REQUIRED');
    const dependent = await send(await prepareApply([contract, {...engagement, identifier: 'PILOT-REJECT-DEPENDENT'}]));
    assert.equal(dependent.response.status, 200);
    assert.equal(dependent.body.validRows, 0);
    assert.deepEqual(dependent.body.errors.map(error => error.code), [
      'COMMERCIAL_DUPLICATE', 'COMMERCIAL_IMPORT_DEPENDENCY_UNAVAILABLE',
    ]);

    const missingReference = {...engagement, identifier: 'PILOT-REJECTED-REMAINS', contractNumber: 'PILOT-ADDED-LATER'};
    const beforeReference = await prepareApply([missingReference]);
    const addReference = await send(await prepareApply([{...contract, identifier: missingReference.contractNumber}]));
    assert.equal(addReference.body.validRows, 1);
    const stayRejected = await send(beforeReference);
    assert.equal(stayRejected.body.validRows, 0);
    assert.equal(stayRejected.body.errors[0].code, 'COMMERCIAL_REFERENCE_NOT_FOUND');

    const snapshot = await totals();
    const rollbackApply = await prepareApply([{...contract, identifier: 'PILOT-ROLLBACK'}]);
    await pool.query("alter table audit_logs add constraint synthetic_block_commercial_batch " +
      "check (action <> 'Record Import Batch Outcome' or source <> 'Commercial Drafts CSV') not valid");
    const failedKey = randomUUID();
    const failed = await send(rollbackApply, {key: failedKey});
    assert.equal(failed.response.status, 503);
    assert(!JSON.stringify(failed.body).includes('synthetic_block_commercial_batch'));
    assert.deepEqual(await totals(), snapshot, 'failed batch receipt rolls back the draft, protected event and general audit');
    assert.equal((await pool.query('select count(*)::int n from import_export_idempotency where idempotency_key=$1', [failedKey])).rows[0].n, 0);
    await pool.query('alter table audit_logs drop constraint synthetic_block_commercial_batch');
    const recovered = await send(rollbackApply, {key: failedKey});
    assert.equal(recovered.response.status, 200);
    assert.equal(recovered.body.validRows, 1);
    console.log('Commercial Drafts CSV reconciled protected contract and engagement drafts, partial/replayed batches, same-scope evidence and atomic rollback.');
  } finally {
    await browser.close();
  }
});


await withCommercialDatabase(async ({pool}) => {
  await withCommercialMigrationsThrough(229, directory => runMigrations({pool, rootDir: directory, logger: {log() {}}}));
  await seedCommercialReferences(pool);
  const {manager} = await seedCommercialIdentities(pool);
  const scope = [upgradeFixture.organizationId, upgradeFixture.legalEntityId];
  const {rows: [legacy]} = await pool.query(
    'insert into commercial_draft_events (organization_id,legal_entity_id,actor_id,active_role,source,entity_type,entity_id,action,after_value,reason,correlation_id,operation_id) ' +
    "values ($1,$2,$3,'Admin','Web','Contract','legacy-synthetic-contract','Create Draft','{}','Synthetic legacy audit','legacy-correlation','legacy-operation') returning *",
    [...scope, manager.id]);
  const {rows: [priorLabel]} = await pool.query(
    "insert into import_export_logs (organization_id,legal_entity_id,operation,channel,file_name,status,total_rows,valid_rows,error_rows,user_name) " +
    "values ($1,$2,'Import','Commercial Drafts','legacy-synthetic.csv','Success',1,1,0,'synthetic-reviewer') returning id", scope);
  await migrateCommercialDatabase(pool);
  await migrateCommercialDatabase(pool);
  const {rows: [upgraded]} = await pool.query('select * from commercial_draft_events where id=$1', [legacy.id]);
  assert.deepEqual(upgraded, {...legacy, import_batch_id: null, source_identifier: null});
  assert.equal((await pool.query('select count(*)::int n from import_export_logs where id=$1', [priorLabel.id])).rows[0].n, 1);
  await assert.rejects(pool.query(
    "insert into import_export_logs (organization_id,legal_entity_id,operation,channel,file_name,status,total_rows,valid_rows,error_rows,user_name) " +
    "values ($1,$2,'Import','Commercial Drafts','synthetic-false-receipt.csv','Success',1,1,0,'synthetic-reviewer')", scope),
  error => error.constraint === 'commercial_draft_batch_schema_check');
  console.log('Commercial draft import migration preserved populated Web audit and prior history across upgrade and replay.');
});
