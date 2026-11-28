import assert from 'node:assert/strict';
import {once} from 'node:events';
import {connect} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import express from 'express';
import {createRuntimeShutdown, startPeriodicWorker} from '../server/runtime-lifecycle.mjs';

test('a failed worker still allows other work to drain and pools to close', async () => {
  const other = Promise.withResolvers();
  let closed = false;
  const runtime = createRuntimeShutdown(() => { closed = true; });
  const server = {close: callback => callback()};
  const draining = runtime.stop(server,[() => Promise.reject(new Error('worker failed')), () => other.promise]);
  await delay(0);
  assert.equal(closed,false);
  other.resolve();
  await assert.rejects(draining,/worker failed/);
  assert.equal(closed,true);
});

for (const finishesFirst of ['worker', 'request']) {
  test(`shutdown waits for both operations when the ${finishesFirst} finishes first`, {timeout:5000}, async t => {
    const workerStarted = Promise.withResolvers();
    const finishWorker = Promise.withResolvers();
    const requestStarted = Promise.withResolvers();
    const finishRequest = Promise.withResolvers();
    let jobs = 0, admitted = 0, poolCloses = 0;
    const runtime = createRuntimeShutdown(async () => { poolCloses++; });
    const app = express();
    app.use(runtime.admit);
    app.get('/', async (_req,res) => {
      admitted++;
      requestStarted.resolve();
      await finishRequest.promise;
      res.send('accepted work completed');
    });
    const server = app.listen(0,'127.0.0.1');
    await once(server,'listening');
    const port = server.address().port;
    const stopWorker = startPeriodicWorker(async () => {
      jobs++;
      workerStarted.resolve();
      await finishWorker.promise;
    }, 5);
    const socket = connect(port,'127.0.0.1');
    t.after(() => {
      finishWorker.resolve(); finishRequest.resolve(); stopWorker();
      socket.destroy(); server.close();
    });
    await once(socket,'connect');
    let response = '';
    socket.setEncoding('utf8').on('data', chunk => { response += chunk; });
    const closed = once(socket,'close');
    socket.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n');
    await Promise.all([requestStarted.promise, workerStarted.promise]);
    const draining = runtime.stop(server,[stopWorker]);
    assert.equal(runtime.stop(server,[stopWorker]),draining);
    assert.equal(server.listening,false);
    // A request can still arrive over an existing connection while the first one finishes.
    socket.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
    if (finishesFirst === 'worker') finishWorker.resolve();
    else { finishRequest.resolve(); await closed; }
    await delay(25);
    assert.equal(jobs,1);
    assert.equal(poolCloses,0);
    finishWorker.resolve(); finishRequest.resolve();
    await Promise.all([draining,closed]);
    assert.equal(admitted,1);
    assert.equal(poolCloses,1);
    assert.match(response,/accepted work completed/);
    assert.match(response,/503 Service Unavailable/);
  });
}
