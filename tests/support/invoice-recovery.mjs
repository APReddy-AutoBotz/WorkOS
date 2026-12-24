import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

function invoke(databaseUrl, args, input, expected) {
  const result = spawnSync(process.execPath, ['server/invoice-recovery.mjs', ...args], {
    env: {PATH:process.env.PATH, NODE_ENV:'test', APP_MODE:'test', DATABASE_URL:databaseUrl, PGSSLMODE:'disable'},
    encoding:'utf8', input, timeout:30000,
  });
  assert.equal(result.status, expected, 'Unexpected invoice recovery exit');
  if (expected === 1) {
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.trim(), '{"error":"INVOICE_RECOVERY_UNAVAILABLE"}');
    return;
  }
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

export function captureInvoices(databaseUrl) {
  const reference = invoke(databaseUrl, ['--capture'], '', 0);
  assert.deepEqual(Object.keys(reference), ['format','artifacts','confirmations','unresolved','sha256']);
  assert.equal(reference.format, 'invoice-recovery-v1');
  assert.match(reference.sha256, /^[0-9a-f]{64}$/);
  return reference;
}

export function compareInvoices(databaseUrl, reference, expected) {
  const {matches, unresolved} = expected;
  const result = invoke(databaseUrl, ['--compare'], JSON.stringify(reference) + '\n', matches && !unresolved ? 0 : 2);
  assert.deepEqual(result, expected);
}

export function checkReferenceErrors(databaseUrl, reference) {
  const line = JSON.stringify(reference);
  for (const input of ['', line + '\n' + line, line.replace('v1','v9'), line + ' '.repeat(1024),
    JSON.stringify({...reference,extra:1}), JSON.stringify({...reference,artifacts:-1})]) {
    invoke(databaseUrl, ['--compare'], input, 1);
  }
  invoke(databaseUrl, ['--compare', 'extra'], line, 1);
  const altered = (reference.sha256[0] === '0' ? '1' : '0') + reference.sha256.slice(1);
  compareInvoices(databaseUrl, {...reference,sha256:altered},
    {matches:false, artifacts:1, confirmations:1, unresolved:0});
}

export function checkProviderRecovery(databaseUrl, unresolved, artifacts) {
  const reference = captureInvoices(databaseUrl);
  compareInvoices(databaseUrl, reference, {matches:true, artifacts, confirmations:0, unresolved});
}
