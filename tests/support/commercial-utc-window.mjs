import { setTimeout as delay } from 'node:timers/promises';

// Preview tokens and daily retainer periods use the database's current UTC
// date. Align setup only. Never move the application clock or retry a failure.
const minute = 60_000;
const day = 24 * 60 * minute;
const databaseTime = async (pool) => {
  const { rows: [row] } = await pool.query('select clock_timestamp() as observed_at');
  const ms = row.observed_at.getTime();
  if (!Number.isFinite(ms)) throw new Error('Invalid PostgreSQL fixture clock.');
  return ms;
};

export async function startCommercialDay(pool, { timedStage = false, wait = delay } = {}) {
  const now = await databaseTime(pool);
  const remaining = day - (now % day);
  // Leave two minutes for setup and assertions plus the optional two-minute
  // reminder and escalation stage in the delegated budget journey.
  if (remaining > (timedStage ? 4 : 2) * minute) return;
  console.log('Waiting for the next UTC day before seeding commercial fixtures.');
  await wait(remaining + 50);
  if (await databaseTime(pool) < now + remaining) {
    throw new Error('PostgreSQL did not reach the next UTC day before setup.');
  }
}
