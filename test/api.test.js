'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadUsage } = require('../lib/clean');
const { createServer } = require('../server');

let server;
let base;

test.before(async () => {
  server = createServer(loadUsage(path.join(__dirname, '..', 'data', 'service-usage.json')));
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => server.close());

const get = async (url) => {
  const res = await fetch(base + url);
  return { status: res.status, body: res.headers.get('content-type').includes('json') ? await res.json() : await res.text() };
};

test('service filter returns only that service', async () => {
  const { status, body } = await get('/api/usage?service=search');
  assert.equal(status, 200);
  assert.equal(body.count, 30);
  assert.ok(body.rows.every((r) => r.service === 'search'));
});

test('date range filter is inclusive', async () => {
  const { body } = await get('/api/usage?from=2026-10-29&to=2026-10-30');
  assert.equal(body.count, 16);
});

test('unknown service is a 400', async () => {
  const { status, body } = await get('/api/usage?service=nope');
  assert.equal(status, 400);
  assert.match(body.error, /Unknown service/);
});

test('bad date is a 400', async () => {
  const { status } = await get('/api/summary?from=2026-13-01');
  assert.equal(status, 400);
});

test('from after to gives an empty result, not an error', async () => {
  const { status, body } = await get('/api/summary?from=2026-10-20&to=2026-10-10');
  assert.equal(status, 200);
  assert.deepEqual(body.services, []);
  assert.deepEqual(body.alerts, []);
});

test('summary flags search and lists data issues', async () => {
  const { body } = await get('/api/summary');
  assert.deepEqual(body.alerts.map((a) => a.service), ['search']);
  assert.ok(body.issues.length >= 6);
  assert.equal(body.meta.services.length, 8);
});

test('static files cannot escape the public folder', async () => {
  const { status } = await get('/..%2Fserver.js');
  assert.equal(status, 404);
});

test('serves the page', async () => {
  const { status, body } = await get('/');
  assert.equal(status, 200);
  assert.match(body, /Service health/);
});
