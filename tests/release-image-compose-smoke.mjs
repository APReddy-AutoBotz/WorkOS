import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';

const [image, ...extra] = process.argv.slice(2);
assert.equal(extra.length, 0, 'Supply at most one locally built image reference');
const project = 'workos-release-smoke-' + randomBytes(8).toString('hex');
const env = {...process.env};
for (const name of ['POSTGRES_DB','POSTGRES_USER','POSTGRES_PASSWORD','DATABASE_URL','API_SESSION_SECRET',
  'APP_URL','ENTRA_TENANT_ID','ENTRA_CLIENT_ID','ENTRA_CLIENT_SECRET','ENTRA_REDIRECT_URI']) {
  env[name] = 'synthetic-release-compose';
}
delete env.WORKOS_RELEASE_IMAGE;
const composeArgs = ['compose', '--project-name', project, '--env-file',
  process.platform === 'win32' ? 'NUL' : '/dev/null', '-f', 'compose.yaml', '-f', 'compose.release.yaml'];
const docker = (args, variables = env) => {
  const result = spawnSync('docker', args, {env: variables, encoding: 'utf8', timeout: 60_000});
  if (result.error) throw result.error;
  return result;
};
const checked = (args, variables) => {
  const {status, stdout, stderr} = docker(args, variables);
  assert.equal(status, 0, stderr.trim());
  return stdout.trim();
};

const missingReference = docker([...composeArgs, 'config', '--quiet']);
assert.notEqual(missingReference.status, 0);
assert.match(missingReference.stderr, /WORKOS_RELEASE_IMAGE/);

const absentId = 'sha256:' + randomBytes(32).toString('hex');
const pin = image ? checked(['image','inspect','--format','{{.Id}}',image]) : absentId;
assert.match(pin, /^sha256:[0-9a-f]{64}$/);
const releaseEnv = {...env, WORKOS_RELEASE_IMAGE: pin};
const {services: {app,migrate,db}} = JSON.parse(checked([...composeArgs, 'config', '--format', 'json'], releaseEnv));
for (const service of [app,migrate]) {
  assert.equal(service.image, pin);
  assert.equal(service.pull_policy, 'never');
  assert.equal(service.build, undefined);
  assert.equal(service.environment.APP_MODE, 'production');
}
assert.match(db.image, /^postgres:[^\s]+@sha256:[0-9a-f]{64}$/);
assert.deepEqual(migrate.command, ['node', 'server/migrate.mjs']);
assert.equal(migrate.depends_on.db.condition, 'service_healthy');
assert.equal(app.depends_on.migrate.condition, 'service_completed_successfully');
assert.equal(app.environment.LOCAL_LOGIN_ENABLED, 'false');
assert.equal(app.read_only, true);

if (image) {
  const create = [...composeArgs, 'up', '--no-start', '--no-deps', '--no-build'];
  try {
    const missingImage = docker([...create, 'app'], {...env, WORKOS_RELEASE_IMAGE: absentId});
    assert.notEqual(missingImage.status, 0, 'A release with an absent image must fail');
    assert.equal(checked([...composeArgs,'ps','--all','--quiet','app'], releaseEnv), '');

    checked([...create, 'migrate', 'app'], releaseEnv);
    for (const name of ['migrate','app']) {
      const id = checked([...composeArgs,'ps','--all','--quiet',name], releaseEnv);
      assert.match(id, /^[0-9a-f]{64}$/);
      assert.equal(checked(['container','inspect','--format','{{.Image}}',id]), pin);
    }
  } finally {
    checked([...composeArgs,'down','--volumes'], releaseEnv);
  }
  console.log('Created migration and app containers from the pinned image ID and refused a missing image.');
}
console.log('Verified release Compose rendering, required image selection, and migration ordering.');