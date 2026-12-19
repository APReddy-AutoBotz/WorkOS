import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {jobDigest, repository} from './verify-acceptance-jobs.mjs';
import {validateCandidate, verifyArchive, verifyMerge} from './verify-release-baseline.mjs';

const project = new URL(repository).pathname.slice(1);
const scope = 'Check documentation scope';
const context = 'WorkOS release / integrated tree and dependency audit';

// Minimum named controls for each lane. The reviewed digest pins the complete
// step list, including post-job cleanup and the two PR-only scope skips.
export const requiredSteps = {
  'Check documentation scope': [],
  'Scan full history for secrets': [
    'Scan with Gitleaks'
  ],
  'Verify approval and delegation browser journeys': [
    'Verify legacy approval delegation browser journey',
    'Verify calendar leave browser journey'
  ],
  'Verify browser and integration journeys': [
    'Verify concurrent deployment settings audit and rollback',
    'Verify settings save recovery and role-specific access previews',
    'Verify operational register exports in Chromium and PostgreSQL',
    'Verify project contribution export recovery in React',
    'Verify project contribution and retained export in Chromium',
    'Verify the compiled production login page',
    'Verify the development login page and state-preserving refresh',
    'Verify real notification diagnostics browser journey',
    'Verify contract review, inbox and publication in Chromium'
  ],
  'Verify application contracts and PostgreSQL': [
    'Install locked dependencies',
    'Verify bootstrap hygiene and adversarial scanner fixtures',
    'Type check',
    'Lint and syntax check',
    'Build frontend',
    'Run unit and contract tests',
    'Verify scoped project contribution and retained export in PostgreSQL',
    'Verify patched dependency security behavior'
  ],
  'Verify invoice approval and delivery journeys': [
    'Verify invoice action notices, authorization, upgrade and recipient journey',
    'Verify manual billing confirmation, recovery, upgrade and browser journey'
  ],
  'Verify commercial and invoice journeys': [
    'Verify committed approval corrections and external delivery retries',
    'Verify commercial ownership, approvals, adopted rates, valuation and eligibility in PostgreSQL'
  ],
  'Verify commercial policy and profiles in PostgreSQL': [
    'Verify governed amendments PostgreSQL migration and API acceptance',
    'Verify staged budget amendment approvals and populated upgrade'
  ],
  'Verify calendar leave and delegation in PostgreSQL': [
    'Verify calendar leave intake and decisions in PostgreSQL'
  ],
  'Verify commercial drafting, lifecycle and notices': [
    'Verify commercial drafting PostgreSQL migration and API acceptance',
    'Verify real commercial drafting PostgreSQL browser journey',
    'Verify opt-in approval completion delivery',
    'Verify opt-in informational digests'
  ],
  'Verify invoice batch approval and billing reconciliation': [
    'Verify invoice batch approval, upgrades and browser decisions',
    'Verify scoped T&M reconciliation, control totals and CSV export'
  ],
  'Run application and deployment checks': [
    'Verify packaged identity, readiness and module release journeys',
    'Run fresh-install, upgrade, and concurrent migration tests',
    'Verify production mutation inventory and append-only audit governance',
    'Verify retention policy and legal holds in PostgreSQL and Chromium',
    'Verify audited deployment session lifetime and database permissions',
    'Verify delivery monitoring with PostgreSQL',
    'Measure Standard-profile authenticated API performance',
    'Rehearse PostgreSQL archive recovery and verify restored application access',
    'Audit locked dependencies',
    'Validate production Compose configuration',
    'Verify pinned deployment inputs',
    'Verify container refuses incomplete production configuration',
    'Verify import and audit history browser interactions',
    'Verify real import-to-audit browser and PostgreSQL journey',
    'Reconcile linked buyer imports in Chromium and PostgreSQL',
    'Verify governed commercial draft CSV import',
    'Verify audited Data Quality downloads in Chromium',
    'Verify real scoped client profiles PostgreSQL browser journey',
    'Package tested container and runtime inventories',
    'Verify tested bundle rejects changed release evidence',
    'Stage container for the final CI gate'
  ],
  'Validate application, migrations, and container': [
    'Require the selected checks',
    'Download the staged container by artifact ID',
    'Verify the received container evidence',
    'Retain checksummed container evidence'
  ]
};

function positive(value) {
  assert(Number.isSafeInteger(value) && value > 0, 'Expected positive evidence ID');
}

function checkRecord(record) {
  validateCandidate(record);
  assert.equal(record.integration, 'squash');
  positive(record.attempt);
  assert.match(record.jobDigest, /^[a-f0-9]{64}$/);
}

function checkJobs({total_count, jobs}, record, runUrl) {
  const remaining = new Set(Object.keys(requiredSteps));
  assert.equal(total_count, remaining.size);
  assert.equal(jobs.length, total_count);
  const ids = new Set();
  let passed = 0;
  for (const job of jobs) {
    positive(job.id);
    assert(!ids.has(job.id) && remaining.delete(job.name), 'Duplicate or unexpected job');
    ids.add(job.id);
    assert.equal(job.html_url, runUrl + '/job/' + job.id);
    assert.equal(job.run_id, record.workflowRun);
    assert.equal(job.run_attempt, record.attempt);
    assert.equal(job.head_branch, 'main');
    assert.equal(job.head_sha, record.testedMerge);
    assert.equal(job.workflow_name, 'WorkOS CI');
    assert.equal(job.status, 'completed');
    assert.equal(job.conclusion, 'success');
    const needed = new Set(requiredSteps[job.name]);
    let last = 0;
    for (const step of job.steps) {
      positive(step.number);
      assert(step.number > last, 'Duplicate or reordered step');
      last = step.number;
      assert.equal(step.status, 'completed');
      if (job.name === scope && [2, 3].includes(step.number)) {
        assert.equal(step.conclusion, 'skipped');
        if (step.number === 2) assert.match(step.name, /^Run actions\/checkout@[a-f0-9]{40}$/);
        else assert.equal(step.name, 'Run set -euo pipefail');
      } else {
        assert.equal(step.conclusion, 'success');
        needed.delete(step.name);
        passed++;
      }
    }
    if (job.name === scope) assert.deepEqual(job.steps.map(s => s.number), [1, 2, 3, 4]);
    assert.equal(needed.size, 0, 'Missing control in ' + job.name);
  }
  assert.equal(jobDigest(jobs), record.jobDigest, 'Different job evidence');
  return passed;
}

export function verifyEvidence(record, {pull, run, jobs, artifact, status}) {
  checkRecord(record);
  const runUrl = repository + '/actions/runs/' + record.workflowRun;
  assert.equal(pull.number, record.pullRequest);
  assert.equal(pull.merged, true);
  assert.equal(pull.merge_commit_sha, record.testedMerge);
  assert.equal(pull.base.ref, 'main');
  assert.equal(pull.base.sha, record.base);
  assert.equal(pull.head.sha, record.head);
  for (const source of [pull.base, pull.head]) assert.equal(source.repo.full_name, project);
  assert.equal(run.id, record.workflowRun);
  assert.equal(run.repository.id, 1342962733);
  assert.equal(run.workflow_id, 375064631);
  assert.equal(run.html_url, runUrl);
  assert.equal(run.repository.full_name, project);
  assert.equal(run.head_repository.full_name, project);
  assert.equal(run.path, '.github/workflows/workos-ci.yml');
  assert.equal(run.name, 'WorkOS CI');
  assert.equal(run.event, 'push');
  assert.equal(run.head_sha, record.testedMerge);
  assert.equal(run.head_branch, 'main');
  assert.equal(run.run_attempt, record.attempt);
  assert.equal(run.status, 'completed');
  assert.equal(run.conclusion, 'success');
  const passed = checkJobs(jobs, record, runUrl);

  assert.equal(status.sha, record.testedMerge);
  assert.equal(status.state, 'success');
  const aggregate = status.statuses.filter(row => row.context === context);
  assert.equal(aggregate.length, 1);
  assert.equal(aggregate[0].state, 'success');
  assert.equal(aggregate[0].target_url, runUrl);
  assert(Date.parse(aggregate[0].created_at) >= Date.parse(run.updated_at), 'Aggregate predates completed attempt');

  assert.equal(artifact.id, record.artifactId);
  assert.equal(artifact.workflow_run.id, record.workflowRun);
  assert.equal(artifact.workflow_run.head_sha, record.testedMerge);
  assert.equal(artifact.name, 'tested-image-' + record.testedMerge + '-' + record.attempt);
  assert.equal(artifact.expired, false);
  assert.equal(artifact.size_in_bytes, record.archiveBytes);
  assert.equal(artifact.digest, 'sha256:' + record.archiveSha256);
  return {revision: record.testedMerge, runUrl, attempt: record.attempt,
    jobs: jobs.total_count, passed, skippedScopeSteps: 2, artifactId: artifact.id};
}

function github(path) {
  const result = execFileSync('gh', ['api', '--hostname', 'github.com', 'repos/' + project + '/' + path],
    {encoding:'utf8', maxBuffer: 8 * 1024 * 1024, timeout:60000, stdio:['ignore','pipe','pipe']});
  return JSON.parse(result);
}

export async function verifyIntegrated(record, zip, get = github, readGit) {
  checkRecord(record);
  verifyMerge(record, readGit);
  await verifyArchive(record, zip);
  const run = 'actions/runs/' + record.workflowRun;
  return verifyEvidence(record, {
    pull: get('pulls/' + record.pullRequest),
    jobs: get(run + '/attempts/' + record.attempt + '/jobs?per_page=100'),
    artifact: get('actions/artifacts/' + record.artifactId),
    status: get('commits/' + record.testedMerge + '/status'),
    run: get(run),
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length !== 4) {
    console.error('Usage: node scripts/verify-integrated-candidate.mjs <record.json> <artifact.zip>');
    process.exitCode = 1;
  } else {
    try {
      const record = JSON.parse(readFileSync(process.argv[2], 'utf8'));
      console.log(JSON.stringify(await verifyIntegrated(record, process.argv[3]), null, 2));
    } catch {
      // Git and API errors can contain private evidence. Never echo their bodies.
      console.error('Integrated candidate verification failed. Check the record, Git objects, ZIP and GitHub evidence.');
      process.exitCode = 1;
    }
  }
}
