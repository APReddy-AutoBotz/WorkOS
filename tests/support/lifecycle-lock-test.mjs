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
