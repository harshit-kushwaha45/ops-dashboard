'use strict';

const { addDays, median } = require('./clean');

function errorRate(errors, requests) {
  return requests > 0 ? errors / requests : null;
}

function filterRows(rows, { service, from, to } = {}) {
  return rows.filter((r) =>
    (!service || r.service === service) &&
    (!from || r.date >= from) &&
    (!to || r.date <= to));
}

function aggregate(rows) {
  let requests = 0;
  let errors = 0;
  let cost = 0;
  let costGaps = 0;
  const latencies = [];

  for (const r of rows) {
    requests += r.requests;
    errors += r.errors;
    if (r.cost_usd === null) costGaps += 1;
    else cost += r.cost_usd;
    if (r.p95_ms !== null) latencies.push(r.p95_ms);
  }

  return {
    days: rows.length,
    requests,
    errors,
    // Summed, not an average of daily rates: a quiet Sunday shouldn't weigh as much as a busy Tuesday.
    errorRate: errorRate(errors, requests),
    p95Median: median(latencies),
    cost: Math.round(cost * 100) / 100,
    costGaps,
  };
}

function groupByService(rows) {
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.service)) groups.set(r.service, []);
    groups.get(r.service).push(r);
  }
  return groups;
}

function summarizeServices(rows) {
  return [...groupByService(rows)]
    .map(([service, serviceRows]) => ({ service, region: serviceRows[0].region, ...aggregate(serviceRows) }))
    .sort((a, b) => a.service.localeCompare(b.service));
}

function computeKpis(rows) {
  const totals = aggregate(rows);
  const slowest = summarizeServices(rows)
    .filter((s) => s.p95Median !== null)
    .sort((a, b) => b.p95Median - a.p95Median)[0];

  return {
    totalCost: totals.cost,
    costGaps: totals.costGaps,
    requests: totals.requests,
    errorRate: totals.errorRate,
    slowest: slowest ? { service: slowest.service, p95: slowest.p95Median } : null,
  };
}

function dailyErrorRates(rows) {
  const dates = [...new Set(rows.map((r) => r.date))].sort();
  const series = [...groupByService(rows)].map(([service, serviceRows]) => {
    const byDate = new Map(serviceRows.map((r) => [r.date, errorRate(r.errors, r.requests)]));
    return { service, values: dates.map((d) => (byDate.has(d) ? byDate.get(d) : null)) };
  });
  return { dates, series: series.sort((a, b) => a.service.localeCompare(b.service)) };
}

const DEGRADATION_DEFAULTS = {
  windowDays: 7,
  minDaysPerWindow: 4,
  ratio: 1.5,
  minRateIncrease: 0.005,
};

function detectDegradation(rows, options = {}) {
  const { windowDays, minDaysPerWindow, ratio, minRateIncrease } = { ...DEGRADATION_DEFAULTS, ...options };
  if (rows.length === 0) return [];

  const endDate = options.endDate || rows.reduce((max, r) => (r.date > max ? r.date : max), rows[0].date);
  const recentFrom = addDays(endDate, -(windowDays - 1));
  const previousFrom = addDays(endDate, -(2 * windowDays - 1));
  const previousTo = addDays(endDate, -windowDays);

  const alerts = [];
  for (const [service, serviceRows] of groupByService(rows)) {
    const recent = aggregate(filterRows(serviceRows, { from: recentFrom, to: endDate }));
    const previous = aggregate(filterRows(serviceRows, { from: previousFrom, to: previousTo }));
    if (recent.days < minDaysPerWindow || previous.days < minDaysPerWindow) continue;

    const reasons = [];
    if (recent.errorRate !== null && previous.errorRate !== null &&
        recent.errorRate - previous.errorRate >= minRateIncrease &&
        recent.errorRate >= previous.errorRate * ratio) {
      reasons.push('errors');
    }
    if (recent.p95Median !== null && previous.p95Median !== null &&
        recent.p95Median >= previous.p95Median * ratio) {
      reasons.push('latency');
    }
    if (reasons.length === 0) continue;

    alerts.push({
      service,
      reasons,
      window: { recent: [recentFrom, endDate], previous: [previousFrom, previousTo] },
      recent: { errorRate: recent.errorRate, p95: recent.p95Median },
      previous: { errorRate: previous.errorRate, p95: previous.p95Median },
    });
  }

  const severity = (a) => (a.recent.errorRate || 0) / (a.previous.errorRate || Infinity) + (a.recent.p95 || 0) / (a.previous.p95 || Infinity);
  return alerts.sort((a, b) => severity(b) - severity(a));
}

module.exports = {
  filterRows,
  aggregate,
  summarizeServices,
  computeKpis,
  dailyErrorRates,
  detectDegradation,
  DEGRADATION_DEFAULTS,
};
