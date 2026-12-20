import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

export async function verifyPolicyAccess(pool, check, validators) {
  const c = await pool.connect();
  const role = 'policy_check_' + randomBytes(8).toString('hex');
  try {
    await c.query('begin');
    await c.query(`create role ${role} nologin`);
    await c.query(`grant usage on schema public to ${role}`);
    for (const name of validators) {
      assert.match(name, /^valid_[a-z_]+$/);
      await c.query(`grant execute on function public.${name}(jsonb) to ${role}`);
    }
    for (const name of validators) {
      await c.query('savepoint access_test');
      await c.query(`revoke execute on function public.${name}(jsonb) from public, ${role}`);
      await c.query(`set local role ${role}`);
      const log = [];
      await assert.rejects(check(c, e => log.push(e.code)), {
        statusCode: 503, code: 'POLICY_VALIDATION_UNAVAILABLE',
        message: 'Policy validation is unavailable. Ask an administrator to check the setup.',
      });
      assert.deepEqual(log, ['POLICY_VALIDATION_DENIED_' + name]);
      await c.query('rollback to access_test');
    }
    await c.query(`set local role ${role}`);
    await check(c, () => assert.fail('Unexpected denial after access was restored'));
  } finally {
    await c.query('rollback');
    c.release();
  }
}
