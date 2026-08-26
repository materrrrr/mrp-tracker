/**
 * Service-worker behaviour, exercised through the message handler with stubbed
 * chrome.* and fetch.
 *
 * The rules being pinned down here are the ones whose failure is silent: not
 * re-logging the same product all afternoon, and *not* marking a product as
 * logged when the request actually failed.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const EXT = path.join(__dirname, '..');

function loadWorker() {
  const store = {};
  const calls = [];
  let listener = null;
  let nextResponse = { ok: true, status: 201, body: { product: { id: 1 }, snapshot: { id: 1 } } };

  const sandbox = {
    console,
    URL,
    Promise,
    Date,
    Math,
    JSON,
    isFinite,
    setTimeout,
    crypto: { randomUUID: () => '00000000-1111-2222-3333-444444444444' },
    chrome: {
      storage: {
        local: {
          get: async (keys) => {
            const wanted = Array.isArray(keys) ? keys : [keys];
            const out = {};
            wanted.forEach((key) => {
              if (key in store) out[key] = store[key];
            });
            return out;
          },
          set: async (values) => Object.assign(store, values),
          clear: async () => {
            Object.keys(store).forEach((key) => delete store[key]);
          }
        }
      },
      runtime: {
        onMessage: { addListener: (fn) => { listener = fn; } },
        onInstalled: { addListener: () => {} },
        openOptionsPage: () => {}
      }
    },
    fetch: async (url, options) => {
      calls.push({ url, options });
      if (nextResponse instanceof Error) throw nextResponse;
      return {
        ok: nextResponse.ok,
        status: nextResponse.status,
        json: async () => nextResponse.body
      };
    },
    importScripts: () => {}
  };
  sandbox.self = sandbox;
  const context = vm.createContext(sandbox);

  for (const file of ['lib/parse.js', 'lib/retailers.js', 'background.js']) {
    vm.runInContext(fs.readFileSync(path.join(EXT, file), 'utf8'), context, { filename: file });
  }

  return {
    store,
    calls,
    setResponse: (response) => { nextResponse = response; },
    send: (message) =>
      new Promise((resolve) => {
        listener(message, {}, resolve);
      })
  };
}

const SNAPSHOT = {
  retailer: 'flipkart',
  external_id: 'MOBH7YZ9J6QGZZEQ',
  title: 'POCO X7 Pro 5G (Yellow, 256 GB)',
  price: 23999,
  mrp: 31999,
  url: 'https://www.flipkart.com/poco-x7-pro-5g/p/itm0a066ed95064a',
  captured_at: '2026-08-20T09:14:00.000Z',
  sources: { price: 'page-state', mrp: 'page-state' }
};

test('a good snapshot is posted to the API with the install id', async () => {
  const worker = loadWorker();
  const result = await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });

  assert.equal(result.status, 'logged');
  assert.equal(worker.calls.length, 1);
  assert.equal(worker.calls[0].url, 'http://localhost:8000/api/price-log');
  assert.equal(worker.calls[0].options.headers['X-Install-Id'], '00000000-1111-2222-3333-444444444444');

  const body = JSON.parse(worker.calls[0].options.body);
  assert.equal(body.price, 23999);
  assert.equal(body.mrp, 31999);
  assert.equal(body.captured_at, '2026-08-20T09:14:00.000Z');
  assert.equal('install_id' in body, false, 'the id travels in a header, not the payload');
});

test('the same product is not logged twice within the dedupe window', async () => {
  const worker = loadWorker();
  await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });
  const second = await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });

  assert.equal(second.status, 'skipped');
  assert.equal(worker.calls.length, 1, 'no second request');
});

test('a different product on the same site still goes through', async () => {
  const worker = loadWorker();
  await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });
  const other = await worker.send({
    type: 'REAL_MRP_SNAPSHOT',
    snapshot: { ...SNAPSHOT, external_id: 'SOMETHINGELSE' }
  });
  assert.equal(other.status, 'logged');
  assert.equal(worker.calls.length, 2);
});

test('a failed request is retried on the next visit rather than being swallowed', async () => {
  const worker = loadWorker();
  worker.setResponse(new Error('Failed to fetch'));
  const failed = await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });
  assert.equal(failed.status, 'error');

  worker.setResponse({ ok: true, status: 201, body: { product: { id: 1 } } });
  const retried = await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });
  assert.equal(retried.status, 'logged', 'the failure must not count as "seen"');
});

test('a rejected snapshot is reported with the status code', async () => {
  const worker = loadWorker();
  worker.setResponse({ ok: false, status: 429, body: {} });
  const result = await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });
  assert.equal(result.status, 'error');
  assert.equal(result.detail, 'HTTP 429');
  assert.equal(worker.store.stats.failed, 1);
});

test('an incomplete snapshot never reaches the network', async () => {
  const worker = loadWorker();
  const result = await worker.send({
    type: 'REAL_MRP_SNAPSHOT',
    snapshot: { ...SNAPSHOT, price: null }
  });
  assert.equal(result.status, 'incomplete');
  assert.deepEqual([...result.missing], ['price']);
  assert.equal(worker.calls.length, 0);
  assert.equal(worker.store.health.flipkart.outcome, 'incomplete');
});

test('pausing stops everything', async () => {
  const worker = loadWorker();
  await worker.send({ type: 'REAL_MRP_SET_SETTINGS', settings: { enabled: false } });
  const result = await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });
  assert.equal(result.status, 'paused');
  assert.equal(worker.calls.length, 0);
});

test('a custom API base is used for both logging and lookups', async () => {
  const worker = loadWorker();
  await worker.send({
    type: 'REAL_MRP_SET_SETTINGS',
    settings: { apiBase: 'https://mrp.example.org/' }
  });
  await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });
  assert.equal(worker.calls[0].url, 'https://mrp.example.org/api/price-log');

  worker.setResponse({ ok: true, status: 200, body: { product: {}, series: [], verdict: {} } });
  await worker.send({ type: 'REAL_MRP_LOOKUP', retailer: 'flipkart', externalId: 'A B&C' });
  assert.equal(
    worker.calls[1].url,
    'https://mrp.example.org/api/lookup?retailer=flipkart&external_id=A%20B%26C'
  );
});

test('a lookup for an untracked product is reported as such, not as an error', async () => {
  const worker = loadWorker();
  worker.setResponse({ ok: false, status: 404, body: {} });
  const result = await worker.send({ type: 'REAL_MRP_LOOKUP', retailer: 'flipkart', externalId: 'nope' });
  assert.equal(result.status, 'not-tracked');
});

test('clearing local data removes the install id and the dedupe record', async () => {
  const worker = loadWorker();
  await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });
  assert.ok(worker.store.installId);
  assert.ok(worker.store.seen);

  await worker.send({ type: 'REAL_MRP_CLEAR_LOCAL' });
  assert.deepEqual(Object.keys(worker.store), []);
});

test('the stored health record is what the popup needs for its self-test', async () => {
  const worker = loadWorker();
  await worker.send({
    type: 'REAL_MRP_SNAPSHOT',
    snapshot: { ...SNAPSHOT, mrp: null, sources: { price: 'heuristic' } }
  });
  const health = worker.store.health.flipkart;
  assert.equal(health.outcome, 'logged');
  assert.equal(health.sources.price, 'heuristic');
  assert.equal(health.price, 23999);
});

test('the ingest token is sent only when one is configured', async () => {
  const worker = loadWorker();
  await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });
  assert.equal('X-Ingest-Token' in worker.calls[0].options.headers, false);

  await worker.send({ type: 'REAL_MRP_SET_SETTINGS', settings: { ingestToken: 's3cret' } });
  await worker.send({
    type: 'REAL_MRP_SNAPSHOT',
    snapshot: { ...SNAPSHOT, external_id: 'ANOTHERONE' }
  });
  assert.equal(worker.calls[1].options.headers['X-Ingest-Token'], 's3cret');
});

test('a rejected token is reported in words, not as a bare status code', async () => {
  const worker = loadWorker();
  worker.setResponse({ ok: false, status: 401, body: {} });
  const result = await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });
  assert.match(result.detail, /access token/);
  assert.match(worker.store.stats.lastError, /Settings/);
});

test('erasing server data calls DELETE for this install id, with the token', async () => {
  const worker = loadWorker();
  await worker.send({
    type: 'REAL_MRP_SET_SETTINGS',
    settings: { apiBase: 'https://mrp.example.org', ingestToken: 's3cret' }
  });
  await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });

  worker.setResponse({ ok: true, status: 200, body: { snapshots_unlinked: 4 } });
  const result = await worker.send({ type: 'REAL_MRP_FORGET_SERVER' });

  const call = worker.calls[worker.calls.length - 1];
  assert.equal(call.options.method, 'DELETE');
  assert.equal(
    call.url,
    'https://mrp.example.org/api/install/00000000-1111-2222-3333-444444444444'
  );
  assert.equal(call.options.headers['X-Ingest-Token'], 's3cret');
  assert.equal(result.status, 'ok');
  assert.equal(result.unlinked, 4);
});

test('erasing server data says so plainly when there is no install id yet', async () => {
  const worker = loadWorker();
  const result = await worker.send({ type: 'REAL_MRP_FORGET_SERVER' });

  assert.equal(result.status, 'nothing');
  // No install id means nothing was ever sent, so nothing should be requested.
  assert.equal(worker.calls.length, 0);
});

test('a rejected erasure names the token rather than an HTTP code', async () => {
  const worker = loadWorker();
  await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });

  worker.setResponse({ ok: false, status: 401, body: {} });
  const result = await worker.send({ type: 'REAL_MRP_FORGET_SERVER' });

  assert.equal(result.status, 'error');
  assert.match(result.detail, /access token/);
});

test('an unreachable tracker does not report a successful erasure', async () => {
  const worker = loadWorker();
  await worker.send({ type: 'REAL_MRP_SNAPSHOT', snapshot: { ...SNAPSHOT } });

  worker.setResponse(new Error('Failed to fetch'));
  const result = await worker.send({ type: 'REAL_MRP_FORGET_SERVER' });

  assert.equal(result.status, 'error');
  assert.match(result.detail, /Failed to fetch/);
});
