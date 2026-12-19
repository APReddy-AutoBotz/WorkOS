import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {jobDigest, repository} from '../scripts/verify-acceptance-jobs.mjs';
import {requiredSteps, verifyEvidence, verifyIntegrated} from '../scripts/verify-integrated-candidate.mjs';

const file = new URL(import.meta.url);
const bytes = readFileSync(file);
const source = {id:1342962733, full_name:new URL(repository).pathname.slice(1)};
const runUrl = repository + '/actions/runs/100';
const completed = {status:'completed', conclusion:'success'};

function fixture() {
  const record = {
    pullRequest:5, integration:'squash', head:'a'.repeat(40), base:'b'.repeat(40),
    testedMerge:'c'.repeat(40), tree:'d'.repeat(40), workflowRun:100, attempt:2,
    artifactId:400, archiveBytes:bytes.length, archiveSha256:createHash('sha256').update(bytes).digest('hex'),
    imageConfigDigest:'sha256:' + 'e'.repeat(64),
  };
  const run = {...completed, id:100, workflow_id:375064631, html_url:runUrl, name:'WorkOS CI',
    path:'.github/workflows/workos-ci.yml', repository:source, head_repository:source,
    event:'push', head_sha:record.testedMerge, head_branch:'main', run_attempt:2, updated_at:'2026-01-01T00:05:00Z'};
  const pull = {number:5, merged:true, merge_commit_sha:record.testedMerge,
    head:{repo:source,sha:record.head}, base:{repo:source,sha:record.base,ref:'main'}};
  const jobs = Object.entries(requiredSteps).map(([name, required], i) => {
    const scope = name === 'Check documentation scope';
    const names = ['Set up job', ...(scope ? ['Run actions/checkout@'+'a'.repeat(40), 'Run set -euo pipefail'] : required), 'Complete job'];
    return {...completed, name, id:i+1, run_id:100, run_attempt:2, head_sha:record.testedMerge,
      head_branch:'main', html_url:runUrl+'/job/'+(i+1), workflow_name:run.name,
      steps:names.map((step, index) => ({name:step, number:index+1, status:'completed',
        conclusion:scope && [1,2].includes(index) ? 'skipped' : 'success'}))};
  });
  record.jobDigest = jobDigest(jobs);
  const artifact = {id:400, workflow_run:{id:100,head_sha:record.testedMerge},
    name:'tested-image-'+record.testedMerge+'-2', expired:false, size_in_bytes:bytes.length, digest:'sha256:'+record.archiveSha256};
  const status = {sha:record.testedMerge, state:'success', statuses:[{state:'success',target_url:runUrl,
    created_at:'2026-01-01T00:06:00Z',context:'WorkOS release / integrated tree and dependency audit'}]};
  return {record, evidence:{run,pull,jobs:{jobs,total_count:13},artifact,status}};
}

test('release verification binds Git, local bytes and five read-only GitHub responses', async () => {
  const {record,evidence} = fixture();
  const paths = new Map([
    ['pulls/5',evidence.pull], ['actions/runs/100/attempts/2/jobs?per_page=100',evidence.jobs],
    ['actions/artifacts/400',evidence.artifact], ['commits/'+record.testedMerge+'/status',evidence.status],
    ['actions/runs/100',evidence.run],
  ]);
  const git = (command, flag, ref) => command === 'cat-file'
    ? 'tree '+record.tree+'\nparent '+record.base : ref.startsWith('FETCH_HEAD') ? record.testedMerge : record.tree;
  const report = await verifyIntegrated(record, file, path => paths.get(path), git);
  assert.equal(report.jobs,13);
  assert.equal(report.skippedScopeSteps,2);
  assert.equal(report.attempt,2);
  assert.equal(report.revision,record.testedMerge);
  const unexpected = () => assert.fail('No API calls until source and bytes match');
  await assert.rejects(verifyIntegrated({...record,archiveSha256:'0'.repeat(64)},file,unexpected,git), /ZIP SHA/);
  await assert.rejects(verifyIntegrated({...record,base:record.head},file,unexpected,git), /distinct/);
  await assert.rejects(verifyIntegrated({...record,attempt:0},file,unexpected,git), /positive/);
});

test('cannot substitute a PR, workflow, older attempt, archive or aggregate', () => {
  for (const change of [
    e => e.pull.merged = false, e => e.pull.head.sha = e.run.head_sha, e => e.pull.base.ref = 'other',
    e => e.pull.merge_commit_sha = e.pull.head.sha, e => e.run.event = 'pull_request',
    e => e.run.head_repository = {full_name:'other/repository'}, e => e.run.workflow_id++,
    e => e.run.path = 'other.yml', e => e.run.run_attempt--, e => e.run.status = 'queued',
    e => e.artifact.expired = true, e => e.artifact.workflow_run.id++, e => e.artifact.id++,
    e => e.artifact.digest = 'sha256:'+'1'.repeat(64), e => e.artifact.size_in_bytes++,
    e => e.artifact.name = 'staged', e => e.status.state = 'pending',
    e => e.status.statuses[0].created_at = '2025-12-01T00:00:00Z',
    e => e.status.statuses[0].target_url = runUrl+'0', e => e.status.statuses[0].state = 'failure',
    e => e.status.statuses.push(e.status.statuses[0]),
  ]) {
    const {record, evidence} = fixture();
    change(evidence);
    assert.throws(() => verifyEvidence(record,evidence), String(change));
  }
});

test('a newly computed digest cannot mask missing or unsuccessful controls', () => {
  for (const change of [
    jobs => jobs.pop(), jobs => jobs[2].id = jobs[1].id, jobs => jobs[2].name = jobs[1].name,
    jobs => jobs[1].run_attempt--, jobs => jobs[1].head_branch = 'feature',
    jobs => jobs[1].html_url += '-other', jobs => jobs[1].conclusion = 'failure',
    jobs => jobs[0].steps[0].conclusion = 'skipped',
    jobs => jobs[0].steps[1].name = 'Missing security check',
    jobs => jobs[1].steps[1].name = 'Scan nothing',
    jobs => jobs[1].steps[1].number = 1,
    jobs => jobs.at(-1).steps[1].status = 'in_progress',
    jobs => jobs.flatMap(j => j.steps).find(s => s.name.startsWith('Rehearse PostgreSQL')).conclusion = 'skipped',
    jobs => jobs.flatMap(j => j.steps).find(s => s.name.includes('register exports')).name = 'Other',
  ]) {
    const {record, evidence} = fixture();
    change(evidence.jobs.jobs);
    record.jobDigest = jobDigest(evidence.jobs.jobs);
    assert.throws(() => verifyEvidence(record,evidence), String(change));
  }
  const {record,evidence} = fixture();
  evidence.jobs.jobs[1].steps[0].name = 'Substituted setup';
  assert.throws(() => verifyEvidence(record,evidence), /Different job evidence/);
});
