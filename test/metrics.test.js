'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadUsage, addDays } = require('../lib/clean');
const { aggregate, computeKpis, detectDegradation } = require('../lib/metrics');

const { rows } = loadUsage(path.join(__dirname, '..', 'data', 'service-usage.json'));

function steadyService(service, days, makeDay) {
  return Array.from({ length: days }, (_, i) => {
    const date = addDays('2026-10-01', i);
    return { date, service, region: 'x', requests: 1000, errors: 5, p95_ms: 100, cost_usd: 1, ...makeDay(date, i) };
  });
}

test('error rate is summed across days, not an average of daily rates', () => {
  const result = aggregate([
    { requests: 1000, errors: 100, p95_ms: 1, cost_usd: 1 },
    { requests: 10, errors: 0, p95_ms: 1, cost_usd: 1 },
  ]);
  // The average of daily rates would be 5%; the true rate is 100 / 1010.
  assert.equal(result.errorRate, 100 / 1010);
});

test('null cost and latency are left out without breaking totals', () => {
  const result = aggregate([
    { requests: 100, errors: 1, p95_ms: null, cost_usd: null },
    { requests: 100, errors: 1, p95_ms: 200, cost_usd: 5 },
  ]);
  assert.equal(result.cost, 5);
  assert.equal(result.costGaps, 1);
  assert.equal(result.p95Median, 200);
});

test('flags search and nothing else on the real data', () => {
  const alerts = detectDegradation(rows);
  assert.deepEqual(alerts.map((a) => a.service), ['search']);
  const [search] = alerts;
  assert.deepEqual(search.reasons, ['errors', 'latency']);
  assert.equal(search.recent.p95, 1102);
  assert.equal(search.previous.p95, 264);
  assert.ok(Math.abs(search.recent.errorRate - 0.02695) < 0.0001);
  assert.ok(Math.abs(search.previous.errorRate - 0.00841) < 0.0001);
});

test('a weekend traffic dip with a steady error rate does not flag', () => {
  const data = steadyService('quiet', 14, (date) => {
    const day = new Date(`${date}T00:00:00Z`).getUTCDay();
    const weekend = day === 0 || day === 6;
    return weekend ? { requests: 400, errors: 2 } : {};
  });
  assert.deepEqual(detectDegradation(data), []);
});

test('a tiny rate change on a near-zero baseline does not flag', () => {
  const data = steadyService('tiny', 14, (_, i) => ({ errors: i < 7 ? 0 : 1 }));
  assert.deepEqual(detectDegradation(data), []);
});

test('needs enough days in both windows before judging', () => {
  const data = steadyService('new', 9, (_, i) => ({ errors: i < 2 ? 1 : 80 }));
  assert.deepEqual(detectDegradation(data), []);
});

test('KPIs on the real data', () => {
  const kpis = computeKpis(rows);
  assert.equal(kpis.costGaps, 1);
  assert.equal(kpis.slowest.service, 'reports');
  assert.ok(kpis.errorRate > 0 && kpis.errorRate < 0.01);
});
