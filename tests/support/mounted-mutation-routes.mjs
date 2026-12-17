import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import express from 'express';

// Capture the app's real registrations with no database, listener or workers.
Object.assign(process.env, {
  NODE_ENV: 'test',
  APP_MODE: 'test',
  DATABASE_URL: '',
  PGSSLMODE: 'disable',
  SERVE_STATIC: 'false',
  AUTO_SEED_DEMO: 'false',
  RESET_DEMO_DATA: 'false',
  ALLOW_TEST_FALLBACK: 'true',
  ENTRA_ENABLED: 'false',
  TEAMS_ENABLED: 'false',
  API_SESSION_SECRET: randomBytes(32).toString('hex'),
});

const mountPaths = new WeakMap();
const prototype = Object.getPrototypeOf(express.Router());
const originalUse = prototype.use;
prototype.use = function (...arguments_) {
  const first = this.stack.length;
  const router = originalUse.apply(this, arguments_);
  const candidate = arguments_[0];
  for (const layer of this.stack.slice(first)) {
    if (layer.handle?.stack) {
      mountPaths.set(layer, typeof candidate === 'string' || Array.isArray(candidate) ? [candidate].flat() : ['/']);
    }
  }
  return router;
};

const writeMethods = new Set(['post', 'put', 'patch', 'delete']);
const writes = new Set();
function collect(stack, prefix) {
  for (const layer of stack) {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods).filter(method => writeMethods.has(method));
      if (!methods.length) continue;
      for (const path of [layer.route.path].flat()) {
        assert.equal(typeof path, 'string', 'Document the newly registered write path pattern');
        const route = (prefix + path).replace(/\/+/g, '/').replace(/\/$/, '') || '/';
        for (const method of methods) writes.add(method.toUpperCase() + ' ' + route);
      }
    } else if (layer.handle?.stack) {
      const paths = mountPaths.get(layer);
      assert(paths, 'Capture the newly mounted child router');
      for (const path of paths) {
        assert.equal(typeof path, 'string', 'Document the newly registered router path pattern');
        collect(layer.handle.stack, prefix + path);
      }
    }
  }
}

const captured = new Error('Mounted WorkOS routes captured');
express.application.listen = function () {
  collect(this._router.stack, '');
  throw captured;
};

try {
  await import('../../server/index.mjs');
  assert.fail('The test-mode application did not reach listener initialization');
} catch (error) {
  if (error !== captured) throw error;
}

console.log(JSON.stringify([...writes].sort()));
