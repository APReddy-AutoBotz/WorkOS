'use strict';

// A CI result only. The controller separately verifies reviews, authorization and all checks.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');

const workflow = '.github/workflows/workos-ci.yml';
const context = 'WorkOS CI / full verification';
const required = [
  'Check documentation scope',
  'Verify application contracts and PostgreSQL',
  'Verify browser and integration journeys',
  'Run application and deployment checks',
  'Validate application, migrations, and container',
  'Scan full history for secrets',
];

function checkRun(run, repository) {
  assert.equal(run.event, 'pull_request');
  assert.equal(run.path, workflow);
  assert.equal(run.name, 'WorkOS CI');
  assert.equal(run.status, 'completed');
  assert.equal(run.repository.full_name, repository);
  assert.equal(run.head_repository.full_name, repository);
  assert.match(run.head_sha, /^[a-f0-9]{40}$/);
  for (const id of [run.id, run.run_number, run.run_attempt, run.workflow_id, run.repository.id])
    assert.ok(Number.isSafeInteger(id) && id > 0);
  assert.equal(run.head_repository.id, run.repository.id);
  assert.equal(run.pull_requests.length, 1);
  const [pr] = run.pull_requests;
  assert.ok(Number.isSafeInteger(pr.number) && pr.number > 0);
  assert.equal(pr.head.repo.id, run.repository.id);
  assert.equal(pr.base.repo.id, run.repository.id);
  assert.equal(pr.head.sha, run.head_sha);
  assert.equal(pr.base.ref, 'main');
  assert.match(pr.base.sha, /^[a-f0-9]{40}$/);
  return pr;
}

function assessJobs(run, page) {
  // More than one page or an incomplete response cannot establish a complete run.
  assert.ok(Array.isArray(page.jobs) && page.jobs.length === page.total_count && page.total_count <= 100);
  const names = new Set();
  for (const job of page.jobs) {
    assert.equal(job.run_id, run.id);
    assert.equal(job.run_attempt, run.run_attempt);
    assert.equal(job.head_sha, run.head_sha);
    assert.ok(job.name && !names.has(job.name));
    names.add(job.name);
  }
  const passed = run.conclusion === 'success' && required.every(name => names.has(name))
    && page.jobs.every(job => job.status === 'completed' && job.conclusion === 'success');
  return {
    context,
    state: passed ? 'success' : 'failure',
    description: passed ? 'All full CI jobs succeeded on the verified revision' : 'Full CI did not complete successfully',
    target_url: 'https://github.com/' + run.repository.full_name + '/actions/runs/' + run.id + '/attempts/' + run.run_attempt,
  };
}

function verify(event, repository, get) {
  const run = event.workflow_run;
  const expected = checkRun(run, repository);
  assert.match(repository, /^[\w.-]+\/[\w.-]+$/);
  const id = run.id;
  const path = 'actions/runs/' + id;
  const definition = get('actions/workflows/workos-ci.yml');
  assert.equal(definition.id, run.workflow_id);
  assert.equal(definition.path, workflow);
  // A PR must not substitute a different CI definition with passing job names.
  const source = sha => get('contents/' + workflow + '?ref=' + sha);
  const trusted = source(expected.base.sha);
  assert.equal(trusted.type, 'file');
  assert.match(trusted.sha, /^[a-f0-9]{40}$/);
  const candidate = source(run.head_sha);
  assert.equal(candidate.type, 'file');
  assert.equal(candidate.sha, trusted.sha);
  const jobs = get(path + '/attempts/' + run.run_attempt + '/jobs?per_page=100');
  const result = assessJobs(run, jobs);
  const latest = get('actions/workflows/workos-ci.yml/runs?event=pull_request&head_sha=' + run.head_sha + '&per_page=100');
  assert.ok(Array.isArray(latest.workflow_runs) && latest.total_count === latest.workflow_runs.length);
  const same = latest.workflow_runs.filter(r => r.pull_requests.some(p => p.number === expected.number));
  assert.ok(latest.workflow_runs.every(r => Number.isSafeInteger(r.run_number) && r.head_sha === run.head_sha
    && r.workflow_id === run.workflow_id && r.pull_requests.length > 0));
  assert.ok(same.some(r => r.id === id));
  assert.ok(same.every(r => r.run_number <= run.run_number && (r.run_number !== run.run_number || r.id === id)));
  const fresh = get(path);
  const link = checkRun(fresh, repository);
  assert.equal(link.number, expected.number);
  assert.equal(link.base.sha, expected.base.sha);
  for (const key of ['id', 'run_attempt', 'run_number', 'head_sha', 'conclusion', 'workflow_id'])
    assert.equal(fresh[key], run[key]);
  const live = get('pulls/' + expected.number);
  assert.equal(live.number, expected.number);
  assert.equal(live.state, 'open');
  assert.equal(live.base.ref, 'main');
  assert.equal(live.head.repo.full_name, repository);
  assert.equal(live.base.repo.full_name, repository);
  assert.equal(live.head.sha, expected.head.sha);
  assert.equal(live.base.sha, expected.base.sha);
  return {sha: run.head_sha, result};
}

function request(repository, route, body) {
  const args = ['api', 'repos/' + repository + '/' + route];
  if (body) args.push('--method', 'POST', '--input', '-');
  return JSON.parse(execFileSync('gh', args, {
    input: body ? JSON.stringify(body) : undefined, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  }));
}

if (require.main === module) {
  const env = process.env;
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_run');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  assert.equal(event.action, 'completed');
  const repository = env.GITHUB_REPOSITORY;
  const {sha, result} = verify(event, repository, route => request(repository, route));
  const receipt = request(repository, 'statuses/' + sha, result);
  assert.equal(receipt.state, result.state);
  assert.equal(receipt.context, context);
  console.log(context, sha, receipt.state, receipt.target_url);
}

module.exports = { verify, assessJobs, request };
