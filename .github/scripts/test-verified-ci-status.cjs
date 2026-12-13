'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { verify } = require('./verified-ci-status.cjs');

function fixture() {
  const repository = { id: 13, full_name: 'example/test' };
  const head = { sha: 'a'.repeat(40), repo: repository };
  const base = { sha: 'b'.repeat(40), repo: repository, ref: 'main' };
  const pr = { number: 7, head, base };
  const run = {
    id: 42, workflow_id: 9, name: 'WorkOS CI', path: '.github/workflows/workos-ci.yml',
    event: 'pull_request', status: 'completed', conclusion: 'success', run_attempt: 2,
    run_number: 12, repository, head_sha: head.sha, head_repository: repository, pull_requests: [pr],
  };
  const names = [
    'Check documentation scope', 'Verify application contracts and PostgreSQL',
    'Verify browser and integration journeys', 'Run application and deployment checks',
    'Validate application, migrations, and container', 'Scan full history for secrets',
  ];
  const page = {
    total_count: names.length,
    jobs: names.map(name => ({
      name, run_id: 42, run_attempt: 2, head_sha: head.sha, status: 'completed', conclusion: 'success',
    })),
  };
  const fresh = structuredClone(run);
  const live = structuredClone({ ...pr, state: 'open' });
  const latest = { total_count: 1, workflow_runs: [structuredClone(run)] };
  const workflow = { id: 9, path: run.path };
  const candidate = { type: 'file', sha: '1'.repeat(40) };
  const routes = new Map([
    ['contents/' + run.path + '?ref=' + base.sha, { ...candidate }],
    ['contents/' + run.path + '?ref=' + head.sha, candidate],
    ['actions/workflows/workos-ci.yml', workflow],
    ['actions/runs/42/attempts/2/jobs?per_page=100', page],
    ['actions/workflows/workos-ci.yml/runs?event=pull_request&head_sha=' + head.sha + '&per_page=100', latest],
    ['actions/runs/42', fresh], ['pulls/7', live],
  ]);
  const check = () => verify({ workflow_run: run }, 'example/test', key => {
    assert.ok(routes.has(key));
    return routes.get(key);
  });
  return { run, fresh, live, latest, page, workflow, check, candidate };
}

test('links a full successful result to the exact attempt and SHA', () => {
  const { sha, result } = fixture().check();
  assert.equal(sha, 'a'.repeat(40));
  assert.equal(result.state, 'success');
  assert.equal(result.context, 'WorkOS CI / full verification');
  assert.equal(result.target_url, 'https://github.com/example/test/actions/runs/42/attempts/2');
});

for (const outcome of ['skipped', 'neutral', 'cancelled', 'failure', 'timed_out', null]) {
  test('rejects extra job with conclusion ' + outcome, () => {
    const { page, check } = fixture();
    page.jobs.push({ ...page.jobs[0], name: 'Additional checks', conclusion: outcome });
    page.total_count++;
    assert.equal(check().result.state, 'failure');
  });
}

test('requires the full job set and a successful run', () => {
  const { page, check } = fixture();
  page.jobs.pop();
  page.total_count--;
  assert.equal(check().result.state, 'failure');
  const failed = fixture();
  failed.fresh.conclusion = failed.run.conclusion = 'failure';
  assert.equal(failed.check().result.state, 'failure');
});

for (const [reason, alter] of Object.entries({
  'other event': f => { f.run.event = 'push'; },
  'different workflow': f => { f.workflow.id++; },
  'changed CI contents': f => { f.candidate.sha = '2'.repeat(40); },
  'foreign head': f => { f.run.head_repository = { ...f.run.repository, id: 24 }; },
  'mixed job attempts': f => { f.page.jobs[0].run_attempt--; },
  'changed revision': f => { f.page.jobs[1].head_sha = 'c'.repeat(40); },
  'duplicated job': f => { f.page.jobs[1] = f.page.jobs[0]; },
  'missing jobs page': f => { f.page.total_count++; },
  'missing runs page': f => { f.latest.total_count++; },
  'ambiguous PR': f => { f.run.pull_requests.push(f.run.pull_requests[0]); },
  'closed PR': f => { f.live.state = 'closed'; },
  'fork': f => { f.live.head.repo.full_name = 'other/test'; },
  'retargeted PR': f => { f.live.base.ref = 'elsewhere'; },
  'updated base': f => { f.live.base.sha = 'd'.repeat(40); },
  'updated head': f => { f.live.head.sha = 'e'.repeat(40); },
  'newer attempt': f => { f.fresh.run_attempt++; },
  'newer run': f => {
    f.latest.total_count++;
    f.latest.workflow_runs.push({ ...f.run, id: 43, run_number: 13, status: 'queued' });
  },
})) {
  test('refuses to publish for ' + reason, () => {
    const f = fixture();
    alter(f);
    assert.throws(f.check, assert.AssertionError);
  });
}
