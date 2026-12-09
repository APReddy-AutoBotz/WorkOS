import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

export async function waitForAdvisoryWaiter(pool, blocker, waiter = null) {
  const deadline = Date.now() + 5000;
  do {
    const {rows} = await pool.query(`select pid from pg_locks
      where locktype='advisory' and not granted and $1::integer=any(pg_blocking_pids(pid))
        and ($2::integer is null or pid=$2) limit 1`, [blocker, waiter]);
    if (rows[0]) return rows[0].pid;
    await delay(25);
  } while (Date.now() < deadline);
  assert.fail('The competing transaction did not wait for the expected advisory lock.');
}

export async function waitForOrganizationScopeLock(pool, blocker) {
  const deadline = Date.now() + 5000;
  do {
    const {rows:[result]} = await pool.query(`
      select exists (
        select from pg_stat_activity
        where datname=current_database() and $1::integer=any(pg_blocking_pids(pid))
          and query like '%for share of o, l%'
      ) waiting
    `, [blocker]);
    if (result.waiting) return;
    await delay(25);
  } while (Date.now() < deadline);
  assert.fail('The delivery transaction did not wait for the organization scope lock.');
}
