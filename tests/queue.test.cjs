const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

function apiError(code, reason) {
  const error = new Error(code);
  error.code = code;
  if (reason) error.reason = reason;
  return error;
}

function setup(respond) {
  const storage = new Map();
  const events = [];
  const listeners = {};
  const timers = [];
  const calls = [];
  const documentListeners = {};
  const window = {
    localStorage: {
      getItem: key => storage.has(key) ? storage.get(key) : null,
      setItem: (key, value) => { storage.set(key, String(value)); },
    },
    addEventListener(name, fn) { (listeners[name] ||= []).push(fn); },
    removeEventListener(name, fn) { listeners[name] = (listeners[name] || []).filter(item => item !== fn); },
    dispatchEvent(event) {
      events.push(event);
      for (const fn of listeners[event.type] || []) fn(event);
      return true;
    },
    Api: {
      call(action, payload) {
        calls.push({ action, payload });
        return Promise.resolve().then(() => respond(action, payload, calls.length));
      },
    },
  };
  class CustomEvent {
    constructor(type, init) { this.type = type; this.detail = (init || {}).detail; }
  }
  const document = {
    visibilityState: 'visible',
    addEventListener(name, fn) { (documentListeners[name] ||= []).push(fn); },
  };
  const context = {
    window, localStorage: window.localStorage, CustomEvent, document,
    setTimeout: fn => { timers.push(fn); return timers.length; },
    setInterval: () => 0,
    Promise, JSON, Date, Math, console,
  };
  runInNewContext(readFileSync(require.resolve('../src/queue.js'), 'utf8'), context);
  return {
    queue: window.Queue, window, events, calls, listeners, documentListeners,
    runTimers() { const pending = timers.splice(0); pending.forEach(fn => fn()); },
    types() { return events.map(event => event.type); },
  };
}

test('stale session keeps the queued write and sends it after a fresh retry', async () => {
  let fresh = false;
  const env = setup(() => fresh ? Promise.resolve({ id: 'server-1' }) : Promise.reject(apiError('unauthorized')));

  const op = env.queue.push('add_tx', { amount: 1000, category_id: 'cafe', occurred_on: '2026-12-03' });
  await env.queue.flush();

  assert.equal(env.queue.size(), 1, 'the write must stay in the queue');
  assert.equal(env.queue.ops()[0].id, op.id);
  assert.equal(env.queue.blocked(), true);
  assert.ok(env.types().includes('queue-blocked'));
  assert.ok(!env.types().includes('queue-failed'), 'nothing is rolled back on an expired session');

  fresh = true;
  await env.queue.retry();

  assert.equal(env.queue.size(), 0, 'the write is sent after the session is refreshed');
  assert.equal(env.queue.blocked(), false);
  assert.ok(env.types().includes('queue-sent'));
  assert.deepEqual(env.calls[0], { action: 'add_tx', payload: { amount: 1000, category_id: 'cafe', occurred_on: '2026-12-03' } });
});

test('an expired session stops the queue instead of skipping later writes', async () => {
  const env = setup(() => Promise.reject(apiError('unauthorized')));

  env.queue.push('add_tx', { amount: 1 });
  env.queue.push('add_tx', { amount: 2 });
  await env.queue.flush();

  assert.equal(env.queue.size(), 2, 'both writes are preserved');
  assert.equal(env.calls.length, 1, 'the second write waits for the first one');
});

test('a network failure keeps the write and retries when the connection returns', async () => {
  let online = false;
  const env = setup(() => online ? Promise.resolve({ id: 'server-1' }) : Promise.reject(apiError('network')));

  env.queue.push('add_tx', { amount: 5 });
  await env.queue.flush();
  assert.equal(env.queue.size(), 1);
  assert.ok(env.types().includes('queue-pending'));

  online = true;
  env.listeners.online[0]({ type: 'online' });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(env.queue.size(), 0);
  assert.ok(env.types().includes('queue-sent'));
});

test('a rejected write is dropped only for a permanent data error', async () => {
  const env = setup(() => Promise.reject(apiError('bad_amount')));

  env.queue.push('add_tx', { amount: -1 });
  await env.queue.flush();

  assert.equal(env.queue.size(), 0, 'invalid data is not retried forever');
  assert.ok(env.types().includes('queue-failed'));
});

test('a new write while blocked waits for an explicit retry', async () => {
  const env = setup(() => Promise.reject(apiError('unauthorized')));
  env.queue.push('add_tx', { amount: 1 });
  await env.queue.flush();
  assert.equal(env.calls.length, 1);

  env.queue.push('add_tx', { amount: 2 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(env.calls.length, 1, 'no retry loop while the session is stale');
  assert.equal(env.queue.size(), 2);
});

test('a bad signature is permanent and rolls the write back', async () => {
  const env = setup(() => Promise.reject(apiError('unauthorized', 'bad_signature')));

  env.queue.push('add_tx', { amount: 1 });
  await env.queue.flush();

  assert.equal(env.queue.size(), 0, 'a bad signature will never become valid by retrying');
  assert.equal(env.queue.blocked(), false);
  assert.ok(env.types().includes('queue-failed'));
  assert.ok(!env.types().includes('queue-blocked'));
});

test('an expired signature with an explicit reason stays queued', async () => {
  let fresh = false;
  const env = setup(() => fresh
    ? Promise.resolve({ id: 'server-1' })
    : Promise.reject(apiError('unauthorized', 'expired')));

  env.queue.push('add_tx', { amount: 1 });
  await env.queue.flush();
  assert.equal(env.queue.size(), 1);
  assert.equal(env.queue.blocked(), true);
  assert.ok(env.types().includes('queue-blocked'));

  fresh = true;
  await env.queue.retry();
  assert.equal(env.queue.size(), 0);
  assert.ok(env.types().includes('queue-sent'));
});
