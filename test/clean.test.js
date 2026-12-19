'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { cleanRows, loadUsage } = require('../lib/clean');

const row = (overrides = {}) => ({
  date: '2026-10-01',
  service: 'auth-api',
  region: 'ap-south-1',
  requests: 1000,
  errors: 10,
  p95_ms: 90,
  cost_usd: 20,
  ...overrides,
});

const problems = (result) => result.issues.map((i) => i.problem).join(' | ');

test('drops exact duplicate rows', () => {
  const result = cleanRows([row(), row()]);
  assert.equal(result.rows.length, 1);
  assert.match(problems(result), /exact duplicate/);
});

test('negative cost is nulled, never sign-flipped, and the row is kept', () => {
  const result = cleanRows([row({ cost_usd: -130.28 })]);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].cost_usd, null);
  assert.equal(result.rows[0].requests, 1000);
  assert.match(problems(result), /negative cost_usd/);
});

test('missing p95 keeps the row with a null latency', () => {
  const result = cleanRows([row({ p95_ms: null })]);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].p95_ms, null);
  assert.match(problems(result), /p95_ms is missing/);
});

test('a miscased name that clashes with an existing row is quarantined, not merged', () => {
  const result = cleanRows([
    row({ service: 'payments-api', requests: 90000, errors: 300 }),
    row({ service: 'web-gateway', date: '2026-09-30', requests: 600000, errors: 500 }),
    row({ service: 'Payments-API', requests: 588035, errors: 737 }),
  ]);
  const payments = result.rows.filter((r) => r.service === 'payments-api');
  assert.equal(payments.length, 1);
  assert.equal(payments[0].requests, 90000);
  assert.equal(result.quarantined.length, 1);
  assert.match(problems(result), /volume matches web-gateway/);
});

test('a miscased name with no clash is just renamed', () => {
  const result = cleanRows([row({ service: 'Ledger' })]);
  assert.equal(result.rows[0].service, 'ledger');
  assert.match(problems(result), /odd casing/);
});

test('rows come back in date order', () => {
  const result = cleanRows([row({ date: '2026-10-03' }), row({ date: '2026-10-01' }), row({ date: '2026-10-02' })]);
  assert.deepEqual(result.rows.map((r) => r.date), ['2026-10-01', '2026-10-02', '2026-10-03']);
  assert.match(problems(result), /not in date order/);
});

test('broken rows are quarantined without crashing', () => {
  const result = cleanRows([
    row(),
    null,
    row({ date: '2026-02-30' }),
    row({ service: '' }),
    row({ requests: 'lots' }),
    row({ errors: -1 }),
    row({ errors: 2000 }),
  ]);
  assert.equal(result.rows.length, 1);
  assert.equal(result.quarantined.length, 6);
});

test('a missing day for a service is reported as a gap', () => {
  const result = cleanRows([
    row({ date: '2026-10-01' }),
    row({ date: '2026-10-03' }),
  ]);
  assert.match(problems(result), /no data for this day/);
  assert.equal(result.rows.length, 2);
});

test('the real dataset cleans to the expected shape', () => {
  const result = loadUsage(path.join(__dirname, '..', 'data', 'service-usage.json'));
  assert.equal(result.rows.length, 239);
  assert.equal(result.quarantined.length, 1);
  assert.equal(new Set(result.rows.map((r) => r.service)).size, 8);
  assert.ok(result.rows.every((r) => r.cost_usd === null || r.cost_usd >= 0));
});

test('rejects data that is not an array', () => {
  assert.throws(() => cleanRows({ rows: [] }), /JSON array/);
});
