import assert from 'node:assert/strict';
import test from 'node:test';
import { startCommercialDay } from './support/commercial-utc-window.mjs';

function fixture(instant, advance = true) {
  let now = Date.parse(instant);
  const waits = [];
  const pool = {
    query: async () => ({ rows: [{ observed_at: new Date(now) }] }),
  };
  const wait = async (ms) => {
    waits.push(ms);
    if (advance) now += ms;
  };
  return { pool, wait, waits };
}

test('commercial setup starts immediately outside the UTC boundary', async () => {
  for (const time of ['2026-12-14T00:00:00Z', '2026-12-13T23:57:59.999Z', '2026-12-14T00:00:00+05:30']) {
    const { pool, wait, waits } = fixture(time);
    await startCommercialDay(pool, { wait });
    assert.deepEqual(waits, []);
  }
});

test('the last two minutes defer setup once, with extra time for delegated reminders', async () => {
  for (const [time, timedStage, expected] of [
    ['2026-12-13T23:58:00Z', false, 120_050],
    ['2026-12-31T23:59:59.999Z', false, 51],
    ['2026-12-14T05:26:00+05:30', true, 240_050],
  ]) {
    const { pool, wait, waits } = fixture(time);
    await startCommercialDay(pool, { timedStage, wait });
    assert.deepEqual(waits, [expected]);
  }
});

test('the drafting browser reserves four minutes for each day-sensitive scenario', async () => {
  for (const [time, expected] of [
    ['2026-12-15T23:55:59.999Z', []],
    ['2026-12-15T23:56:00Z', [240_050]],
    ['2026-12-15T23:59:16Z', [44_050]],
  ]) {
    const { pool, wait, waits } = fixture(time);
    await startCommercialDay(pool, { browserJourney: true, wait });
    assert.deepEqual(waits, expected);
  }
});

test('a clock that fails to advance cannot start a stale scenario', async () => {
  const { pool, wait, waits } = fixture('2026-12-13T23:59:58Z', false);
  await assert.rejects(startCommercialDay(pool, { wait }), /did not reach the next UTC day/);
  assert.equal(waits.length, 1);
});
