import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
const [dockerfile,compose,ci]=await Promise.all([
  read('Dockerfile'),read('compose.yaml'),read('.github/workflows/workos-ci.yml')
]);
const stages=dockerfile.split(/\r?\n/).filter(line=>/^FROM\s/i.test(line));
assert.equal(stages.length,3);
assert.match(stages[0],/^FROM node:[^\s@]+@sha256:[a-f0-9]{64} AS base$/);
assert.deepEqual(stages.slice(1),['FROM base AS build','FROM base AS runtime']);
function databaseReference(config) {
  const matches=[...config.matchAll(/^\s*image:\s*(postgres:[^\s#]+)/gm)];
  assert.equal(matches.length,1,'Expected one PostgreSQL image');
  const reference=matches[0][1];
  assert.match(reference,/^postgres:[^\s@]+@sha256:[a-f0-9]{64}$/);
  return reference;
}
assert.equal(databaseReference(compose),databaseReference(ci),'CI and buyer PostgreSQL images must match');
console.log('Verified shared build/runtime base and identical pinned PostgreSQL deployment and CI inputs.');

const workflow = ci.replaceAll('\r\n','\n');
const journeys = workflow.split('\n  journeys:\n')[1].split('\n  commercial-journeys:\n')[0];
const commercialJourneys = workflow.split('\n  commercial-journeys:\n')[1].split('\n  application:\n')[0];
const application = workflow.split('\n  application:\n')[1].split('\n  validate:\n')[0];
const validate = workflow.split('\n  validate:\n')[1].split('\n  secret-scan:\n')[0];
for (const lane of [journeys,commercialJourneys]) {
  assert.match(lane, /^    needs: scope$/m);
  assert.match(lane, /^    if: needs\.scope\.outputs\.prose != 'true'$/m);
  assert.match(lane, /^    services: \*test_services$/m);
}
assert.match(commercialJourneys, /^      - \*chromium$/m);
assert.match(application, /^    needs: scope$/m);
assert.match(application, /^      container-artifact-id: \$\{\{ steps\.handoff\.outputs\.artifact-id \}\}$/m);
assert.match(application, /^          name: ci-container-handoff-/m);
assert.doesNotMatch(application, /^          name: tested-image-/m);
assert.match(validate, /^    needs: \[scope, database, journeys, commercial-journeys, application, secret-scan\]$/m);
assert.match(validate, /^          COMMERCIAL_JOURNEYS: \$\{\{ needs\.commercial-journeys\.result \}\}$/m);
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
const full = {SCOPE:'success',SECRETS:'success',DATABASE:'success',JOURNEYS:'success',COMMERCIAL_JOURNEYS:'success',APPLICATION:'success',
  PROSE:'',CONTAINER_ARTIFACT_ID:'123456'};
const docs = {...full,PROSE:'true',DATABASE:'skipped',JOURNEYS:'skipped',COMMERCIAL_JOURNEYS:'skipped',APPLICATION:'skipped',CONTAINER_ARTIFACT_ID:''};
const gate = finalSteps[0];
for (const env of [full,docs]) verifyStatus(gate,{expect:true,env});
for (const name of ['SCOPE','SECRETS','DATABASE','JOURNEYS','COMMERCIAL_JOURNEYS','APPLICATION']) {
  for (const status of ['failure','cancelled','skipped']) {
    verifyStatus(gate,{expect:false,env:{...full,[name]:status}});
  }
}
for (const id of ['', '12,34', 'none', '0']) {
  verifyStatus(gate,{expect:false,env:{...full,CONTAINER_ARTIFACT_ID:id}});
}
verifyStatus(gate,{expect:false,env:{...docs,SECRETS:'failure'}});
verifyStatus(gate,{expect:false,env:{...docs,JOURNEYS:'success'}});
verifyStatus(gate,{expect:false,env:{...docs,COMMERCIAL_JOURNEYS:'success'}});

const revision = 'a'.repeat(40);
const received = finalSteps[2];
const directory = await mkdtemp(join(tmpdir(),'workos-container-handoff-'));
try {
  const files = Object.entries({
    'image.tar.gz':'synthetic image', 'npm-runtime.cdx.json':'{}', 'npm-third-party-notices.json':'{}',
    'stylesheet-notices.txt':'synthetic notice', 'alpine-packages.txt':'synthetic package',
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
