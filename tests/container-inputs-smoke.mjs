import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
const [dockerfile,compose,ci,packager,attributes]=await Promise.all([
  read('Dockerfile'),read('compose.yaml'),read('.github/workflows/workos-ci.yml'),read('scripts/package-tested-image.sh'),
  read('.gitattributes')
]);
const stages=dockerfile.split(/\r?\n/).filter(line=>/^FROM\s/i.test(line));
assert.equal(stages.length,4);
assert.match(stages[0],/^FROM node:[^\s@]+@sha256:[a-f0-9]{64} AS base$/);
assert.deepEqual(stages.slice(1),['FROM base AS build','FROM base AS runtime-files','FROM scratch AS runtime']);
const [sourceLayers,runtime]=dockerfile.replaceAll('\r\n','\n').split(/^FROM scratch AS runtime$/m);
assert.match(sourceLayers,/npm sbom --offline --omit=dev --sbom-format=cyclonedx/);
assert.match(runtime,/^COPY --from=runtime-files \/ \/$/m);
assert.match(packager,/cat \/usr\/local\/share\/workos\/npm-runtime\.cdx\.json/);
assert.doesNotMatch(packager,/npm sbom/);
assert.match(attributes,/^server\/schema\.sql text eol=lf\r?$/m);
assert.match(attributes,/^server\/migrations\/\*\.sql text eol=lf\r?$/m);
assert.match(packager,/git ls-tree -rz --full-tree "\$revision" -- package\.json package-lock\.json server shared/);
assert.match(packager,/paths.sort\(\), \[\.\.\.expected.keys\(\)\].sort\(\)/);
assert.match(packager,/assert.equal\(blob, source.sha, 'Image application source bytes differ for ' \+ path\)/);
assert.match(packager,/getMigrationManifest\(\)/);
const sourceCheck = packager.match(/verify_source=\$\(cat <<'NODE'\r?\n([\s\S]*?)\r?\nNODE\r?\n\)/)?.[1];
assert.ok(sourceCheck, 'Expected the image source verifier in the release packager');
const sourceFixture = await mkdtemp(join(tmpdir(),'workos-packaged-source-'));
try {
  await mkdir(join(sourceFixture,'server','migrations'),{recursive:true});
  await mkdir(join(sourceFixture,'shared'));
  const syntheticServer = 'export const ready = true;\n';
  const sources = [
    ['package.json','{}\n'],
    ['package-lock.json','{}\n'],
    ['server/index.mjs',syntheticServer],
    ['server/migration-runner.mjs',
      "export const getMigrationManifest = async () => [{baseline:true},{file:'001_test.sql'}];\n"],
    ['server/schema.sql','select 1;\n'],
    ['server/migrations/001_test.sql','select 2;\n'],
    ['shared/settings.mjs','export const available = true;\n'],
  ];
  const tree = sources.map(([path,body]) => {
    const blob = createHash('sha1').update('blob ' + Buffer.byteLength(body) + '\0').update(body).digest('hex');
    return '100644 blob ' + blob + '\t' + path + '\0';
  }).join('');
  await Promise.all(sources.map(([path,body]) => writeFile(join(sourceFixture,path),body)));
  const verifySource = () => spawnSync(process.execPath,['--input-type=module','-e',sourceCheck], {
    cwd:sourceFixture, input:tree, encoding:'utf8',
  });
  const accepted = verifySource();
  assert.equal(accepted.status,0,accepted.stderr);
  await writeFile(join(sourceFixture,'server','index.mjs'),syntheticServer.replace('\n','\r\n'));
  const converted = verifySource();
  assert.equal(converted.status,1,converted.stderr);
  assert.match(converted.stderr,/Image application source bytes differ for server[/\\]index\.mjs/);
} finally {
  await rm(sourceFixture,{force:true,recursive:true});
}
function databaseReference(config) {
  const matches=[...config.matchAll(/^\s*image:\s*(postgres:[^\s#]+)/gm)];
  assert.equal(matches.length,1,'Expected one PostgreSQL image');
  const reference=matches[0][1];
  assert.match(reference,/^postgres:[^\s@]+@sha256:[a-f0-9]{64}$/);
  return reference;
}
assert.equal(databaseReference(compose),databaseReference(ci),'CI and buyer PostgreSQL images must match');
console.log('Verified pinned runtime inputs, build-stage SBOM extraction and identical PostgreSQL deployment and CI inputs.');

const workflow = ci.replaceAll('\r\n','\n');
const database = workflow.split('\n  database:\n')[1].split('\n  commercial-policy:\n')[0];
const commercialPolicy = workflow.split('\n  commercial-policy:\n')[1].split('\n  leave-delegation:\n')[0];
const leaveDelegation = workflow.split('\n  leave-delegation:\n')[1].split('\n  journeys:\n')[0];
const journeys = workflow.split('\n  journeys:\n')[1].split('\n  approval-browser-journeys:\n')[0];
const approvalBrowserJourneys = workflow.split('\n  approval-browser-journeys:\n')[1].split('\n  commercial-journeys:\n')[0];
const commercialJourneys = workflow.split('\n  commercial-journeys:\n')[1].split('\n  commercial-drafting-journeys:\n')[0];
const commercialDraftingJourneys = workflow.split('\n  commercial-drafting-journeys:\n')[1].split('\n  invoice-journeys:\n')[0];
const invoiceJourneys = workflow.split('\n  invoice-journeys:\n')[1].split('\n  invoice-reconciliation-journeys:\n')[0];
const invoiceReconciliationJourneys = workflow.split('\n  invoice-reconciliation-journeys:\n')[1].split('\n  application:\n')[0];
const application = workflow.split('\n  application:\n')[1].split('\n  validate:\n')[0];
const validate = workflow.split('\n  validate:\n')[1].split('\n  secret-scan:\n')[0];
for (const lane of [commercialPolicy,leaveDelegation,journeys,approvalBrowserJourneys,commercialJourneys,commercialDraftingJourneys,invoiceJourneys,invoiceReconciliationJourneys]) {
  assert.match(lane, /^    needs: scope$/m);
  assert.match(lane, /^    if: needs\.scope\.outputs\.prose != 'true'$/m);
  assert.match(lane, /^    services: \*test_services$/m);
  assert.match(lane, /^    env: \*test_env$/m);
}
assert.match(commercialPolicy, /^      - &chromium$/m);
for (const lane of [journeys,approvalBrowserJourneys,commercialJourneys,commercialDraftingJourneys,invoiceJourneys,invoiceReconciliationJourneys]) {
  assert.match(lane, /^      - \*chromium$/m);
}
assert.match(leaveDelegation, /^      - name: Verify calendar leave intake and decisions in PostgreSQL$/m);
assert.doesNotMatch(database, /^      - name: Verify calendar leave intake and decisions in PostgreSQL$/m);
for (const [name, commands] of Object.entries({
  'Verify legacy approval delegation browser journey': ['        run: npm run test:legacy-approval-browser'],
  'Verify calendar leave browser journey': [
    '        run: |',
    '          npm run test:calendar-leave-journey',
    '          node tests/reviewed-approval-batch-journey-browser-smoke.mjs',
    '          npm run test:named-delegation-journey',
    '          npm run test:leave-approval-journey',
  ],
  'Verify material assignment approvals in browser': [
    '        run: |',
    '          npm run test:assignment-approval-journey',
    '          npm run test:assignment-creation-journey',
  ],
})) {
  const step = '      - name: ' + name + '\n';
  assert.ok(approvalBrowserJourneys.includes(step + commands.join('\n') + '\n'), name + ' must retain its test commands');
  assert.equal(workflow.split(step).length, 2, name + ' must run exactly once');
}
for (const [name, command] of Object.entries({
  'Verify governed amendments PostgreSQL migration and API acceptance': 'npm run test:commercial-amendments-postgres',
  'Verify staged budget amendment approvals and populated upgrade': 'node tests/budget-approval-postgres-smoke.mjs',
  'Verify budget approval thresholds in PostgreSQL': 'node tests/budget-approval-value-threshold-postgres-smoke.mjs',
  'Verify scoped purchase order release reviews and populated upgrade': 'node tests/purchase-order-release-review-postgres-smoke.mjs',
  'Verify contract term review guard and populated upgrade': 'node tests/contract-term-review-postgres-smoke.mjs',
  'Verify staged T&M valuation policy publication and populated upgrade': 'node tests/tm-valuation-policy-review-postgres-smoke.mjs',
  'Verify scoped client profiles PostgreSQL migration and API acceptance': 'npm run test:client-profiles-postgres',
})) {
  const step = '      - name: ' + name + '\n';
  assert.ok(commercialPolicy.includes(step + '        run: ' + command + '\n'), name + ' must retain its test command');
  assert.equal(workflow.split(step).length, 2, name + ' must run exactly once');
}
for (const group of ['invoice action notices','manual billing confirmation','approved invoice export','invoice draft reservations']) {
  const step = new RegExp(`^      - name: Verify ${group}`, 'm');
  assert.match(invoiceJourneys,step);
  assert.doesNotMatch(commercialJourneys,step);
}
for (const [name, scripts] of Object.entries({
  'Verify invoice batch approval, upgrades and browser decisions': [
    'invoice-batch-approval-postgres-smoke.mjs',
    'invoice-batch-approval-upgrade-postgres-smoke.mjs',
    'invoice-batch-approval-journey-browser-smoke.mjs',
  ],
  'Verify scoped T&M reconciliation, control totals and CSV export': [
    'billing-reconciliation-boundaries-smoke.mjs',
    'billing-reconciliation-postgres-smoke.mjs',
    'billing-reconciliation-journey-browser-smoke.mjs',
    'billing-reconciliation-journey-browser-smoke.mjs --reject-reversal',
  ],
})) {
  const step = '      - name: ' + name + '\n';
  const commands = scripts.map(script => '          node tests/' + script + '\n');
  assert.ok(invoiceReconciliationJourneys.includes(step + '        run: |\n' + commands.join('')),
    name + ' must keep its test commands in the parallel invoice reconciliation job');
  assert.equal(workflow.split(step).length, 2, name + ' must run exactly once');
  for (const command of commands) assert.equal(workflow.split(command).length, 2, command.trim() + ' must run exactly once');
}
for (const name of [
  'Verify commercial drafting PostgreSQL migration and API acceptance',
  'Verify real commercial drafting PostgreSQL browser journey',
  'Verify governed lifecycle PostgreSQL migration and API acceptance',
  'Verify real governed lifecycle PostgreSQL browser journey',
  'Verify commercial pre-submission notices and delivery in PostgreSQL',
  'Verify opt-in approval completion delivery',
  'Verify opt-in informational digests',
]) {
  const step = '      - name: ' + name + '\n';
  assert.ok(commercialDraftingJourneys.includes(step), name + ' must run in the independent commercial drafting job');
  assert.equal(workflow.split(step).length, 2, name + ' must run exactly once');
}
for (const [lane, names] of [
  [approvalBrowserJourneys, ["Verify staged work approval PostgreSQL acceptance",
    "Verify UTC deadline notices in PostgreSQL"]],
  [commercialPolicy, ["Verify milestone invoice lifecycle, mixed decisions and populated upgrade",
    "Verify milestone acceptance, staged eligibility and register journey"]],
  [application, ["Verify import and audit history browser interactions",
    "Verify real import-to-audit browser and PostgreSQL journey",
    "Reconcile linked buyer imports in Chromium and PostgreSQL",
    "Verify governed commercial draft CSV import",
    "Verify audited Data Quality downloads in Chromium",
    "Verify real scoped client profiles PostgreSQL browser journey"]],
]) {
  for (const name of names) {
    const step = "      - name: " + name + "\n";
    assert.ok(lane.includes(step), name + " must run in its assigned CI job");
    assert.equal(workflow.split(step).length, 2, name + " must run exactly once");
  }
}
assert.match(application, /^      - \*chromium$/m);
assert.ok(application.indexOf("Verify real scoped client profiles PostgreSQL browser journey") <
  application.indexOf("Package tested container and runtime inventories"));
assert.match(application, /^    needs: scope$/m);
assert.match(application, /^      container-artifact-id: \$\{\{ steps\.handoff\.outputs\.artifact-id \}\}$/m);
assert.match(application, /^          name: ci-container-handoff-/m);
assert.doesNotMatch(application, /^          name: tested-image-/m);
assert.match(validate, /^    needs: \[scope, database, commercial-policy, leave-delegation, journeys, approval-browser-journeys, commercial-journeys, commercial-drafting-journeys, invoice-journeys, invoice-reconciliation-journeys, application, secret-scan\]$/m);
const verificationJobs = {
  DATABASE:'database', COMMERCIAL_POLICY:'commercial-policy', LEAVE_DELEGATION:'leave-delegation', JOURNEYS:'journeys',
  APPROVAL_BROWSER_JOURNEYS:'approval-browser-journeys',
  COMMERCIAL_JOURNEYS:'commercial-journeys', COMMERCIAL_DRAFTING_JOURNEYS:'commercial-drafting-journeys',
  INVOICE_JOURNEYS:'invoice-journeys', INVOICE_RECONCILIATION_JOURNEYS:'invoice-reconciliation-journeys',
  APPLICATION:'application',
};
for (const [variable,job] of Object.entries(verificationJobs)) {
  assert.ok(validate.includes(`\n          ${variable}: \${{ needs.${job}.result }}\n`));
}
assert.match(validate, /^          artifact-ids: \$\{\{ needs\.application\.outputs\.container-artifact-id \}\}$/m);
assert.match(validate, /^          digest-mismatch: error$/m);
assert.match(validate, /^          name: tested-image-\$\{\{ github\.sha \}\}-\$\{\{ github\.run_attempt \}\}$/m);
const finalSteps = validate.split(/^      - name: /m).slice(1);
assert.deepEqual(finalSteps.map(step => step.split('\n')[0]), [
  'Require the selected checks', 'Download the staged container by artifact ID',
  'Verify the received container evidence', 'Retain checksummed container evidence',
]);
for (const step of finalSteps.slice(1)) {
  assert.match(step, /^        if: success\(\) && needs\.scope\.outputs\.prose != 'true'$/m);
}

const commands = step => step.split('\n        run: |\n')[1].trimEnd();
function verifyStatus(step, {expect, cwd, env = {}}) {
  const output = spawnSync('bash', ['--noprofile','--norc','-c',commands(step)], {
    cwd, env: {...process.env,...env}, encoding:'utf8',
  });
  assert.ifError(output.error);
  assert.notEqual(output.status,null,output.signal);
  assert.equal(output.status===0,expect,output.stderr || output.stdout);
}
const variables = Object.keys(verificationJobs);
const full = {SCOPE:'success',SECRETS:'success',PROSE:'',CONTAINER_ARTIFACT_ID:'123456',
  ...Object.fromEntries(variables.map(name => [name,'success']))};
const docs = {...full,PROSE:'true',CONTAINER_ARTIFACT_ID:'',
  ...Object.fromEntries(variables.map(name => [name,'skipped']))};
const gate = finalSteps[0];
for (const env of [full,docs]) verifyStatus(gate,{expect:true,env});
for (const name of ['SCOPE','SECRETS',...variables]) {
  for (const status of ['failure','cancelled','skipped']) {
    verifyStatus(gate,{expect:false,env:{...full,[name]:status}});
  }
}
for (const id of ['', '12,34', 'none', '0']) {
  verifyStatus(gate,{expect:false,env:{...full,CONTAINER_ARTIFACT_ID:id}});
}
verifyStatus(gate,{expect:false,env:{...docs,SECRETS:'failure'}});
for (const name of variables) verifyStatus(gate,{expect:false,env:{...docs,[name]:'success'}});

const revision = 'a'.repeat(40);
const received = finalSteps[2];
const directory = await mkdtemp(join(tmpdir(),'workos-container-handoff-'));
try {
  const files = Object.entries({
    'image.tar.gz':'synthetic image', 'npm-runtime.cdx.json':'{}', 'npm-third-party-notices.json':'{}',
    'stylesheet-notices.txt':'synthetic notice', 'alpine-packages.txt':'synthetic package',
    'base-runtime-inventory.json':'{}',
    'source-commit.txt':revision+'\n', 'image-id.txt':'sha256:'+'b'.repeat(64)+'\n',
  });
  const manifest = files.map(([name,body]) => `${createHash('sha256').update(body).digest('hex')}  ${name}\n`);
  await Promise.all(files.map(([name,body]) => writeFile(join(directory,name),body)));
  await writeFile(join(directory,'SHA256SUMS'),manifest.join(''));
  const verified = {expect:true,cwd:directory,env:{GITHUB_SHA:revision}};
  verifyStatus(received,verified);
  verifyStatus(received,{...verified,expect:false,env:{GITHUB_SHA:'c'.repeat(40)}});
  await writeFile(join(directory,'SHA256SUMS'),manifest.slice(1).join(''));
  verifyStatus(received,{...verified,expect:false});
  await writeFile(join(directory,'SHA256SUMS'),manifest.join(''));
  await writeFile(join(directory,'image.tar.gz'),'different synthetic image');
  verifyStatus(received,{...verified,expect:false});
} finally {
  await rm(directory,{force:true,recursive:true});
}
console.log('Verified independent deployment scheduling, final CI outcomes, exact artifact ID, revision and payload checksums.');
