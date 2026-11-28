import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {resolveWorklogProviderMode} from '../server/modules/imports/worklog-provider.mjs';

// Render only. Compose requires these interpolation inputs even without starting a service.
const env = {...process.env};
for (const name of ['POSTGRES_DB','POSTGRES_USER','POSTGRES_PASSWORD','DATABASE_URL','API_SESSION_SECRET',
  'APP_URL','ENTRA_TENANT_ID','ENTRA_CLIENT_ID','ENTRA_CLIENT_SECRET','ENTRA_REDIRECT_URI']) {
  env[name] = 'synthetic-render-only';
}
delete env.WORKLOG_IMPORT_PROVIDER;
for (const [configured, rendered, readiness] of [
  [undefined, 'csv', 'csv'],
  ['csv', 'csv', 'csv'],
  ['disabled', 'disabled', 'disabled'],
  ['', '', 'unconfigured'],
  ['unsupported', 'unsupported', 'unconfigured'],
]) {
  const output = execFileSync('docker', ['compose', '--env-file', process.platform === 'win32' ? 'NUL' : '/dev/null', 'config', '--format', 'json'], {
    env: configured === undefined ? env : {...env, WORKLOG_IMPORT_PROVIDER: configured},
    encoding: 'utf8',
  });
  const actual = JSON.parse(output).services.app.environment.WORKLOG_IMPORT_PROVIDER;
  assert.equal(actual, rendered);
  assert.equal(resolveWorklogProviderMode(actual), readiness);
}
console.log('Worklog provider Compose defaults, shutdown and invalid settings passed.');
