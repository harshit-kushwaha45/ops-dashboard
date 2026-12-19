'use strict';

const fs = require('node:fs');

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

function isRealDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function isCount(value) {
  return Number.isInteger(value) && value >= 0;
}

function issue(row, problem, action) {
  return {
    date: row && typeof row.date === 'string' ? row.date : null,
    service: row && typeof row.service === 'string' ? row.service : null,
    problem,
    action,
  };
}

function structuralProblem(row) {
  if (row === null || typeof row !== 'object' || Array.isArray(row)) return 'row is not an object';
  if (!isRealDate(row.date)) return `invalid date "${row.date}"`;
  if (typeof row.service !== 'string' || !row.service.trim()) return 'missing service name';
  if (!isCount(row.requests)) return `requests is not a non-negative whole number (${row.requests})`;
  if (!isCount(row.errors)) return `errors is not a non-negative whole number (${row.errors})`;
  if (row.errors > row.requests) return `errors (${row.errors}) exceed requests (${row.requests})`;
  return null;
}

const OPTIONAL_METRICS = {
  p95_ms: 'latency figures',
  cost_usd: 'cost totals',
};

function readOptionalMetric(row, field, issues) {
  const value = row[field];
  const usedIn = OPTIONAL_METRICS[field];
  if (value === null || value === undefined) {
    issues.push(issue(row, `${field} is missing`, `kept the row, left out of ${usedIn}`));
    return null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    issues.push(issue(row, `${field} is not a number (${value})`, `set to null, left out of ${usedIn}`));
    return null;
  }
  if (value < 0) {
    // A negative value is probably a refund or credit line mixed in, but we can't
    // know the real figure, so flipping the sign would invent data.
    issues.push(issue(row, `negative ${field} (${value})`, `set to null, left out of ${usedIn}`));
    return null;
  }
  return value;
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function likelyOwners(row, rowsByKey, services, allRows) {
  return services.filter((service) => {
    if (rowsByKey.has(`${service}|${row.date}`)) return false;
    const typical = median(allRows.filter((r) => r.service === service).map((r) => r.requests));
    return typical !== null && row.requests >= typical * 0.5 && row.requests <= typical * 2;
  });
}

function cleanRows(raw) {
  if (!Array.isArray(raw)) throw new Error('Usage data must be a JSON array of rows');

  const issues = [];
  const quarantined = [];
  const seen = new Set();
  const candidates = [];

  raw.forEach((row, index) => {
    const problem = structuralProblem(row);
    if (problem) {
      issues.push(issue(row, problem, 'quarantined'));
      quarantined.push({ index, row, reason: problem });
      return;
    }
    const fingerprint = JSON.stringify([row.date, row.service, row.region, row.requests, row.errors, row.p95_ms, row.cost_usd]);
    if (seen.has(fingerprint)) {
      issues.push(issue(row, 'exact duplicate of an earlier row', 'dropped'));
      return;
    }
    seen.add(fingerprint);
    candidates.push({ index, row });
  });

  const isSorted = candidates.every((c, i) => i === 0 || candidates[i - 1].row.date <= c.row.date);
  if (!isSorted) {
    issues.push({ date: null, service: null, problem: 'rows are not in date order', action: 'sorted by date' });
  }

  const canonical = candidates.filter((c) => c.row.service === c.row.service.trim().toLowerCase());
  const nonCanonical = candidates.filter((c) => c.row.service !== c.row.service.trim().toLowerCase());
  const knownServices = [...new Set(canonical.map((c) => c.row.service))].sort();

  const rowsByKey = new Map();
  const accept = ({ index, row }, service) => {
    const key = `${service}|${row.date}`;
    if (rowsByKey.has(key)) {
      const reason = `second, different row for ${service} on ${row.date}`;
      issues.push(issue(row, reason, 'quarantined, kept the first row'));
      quarantined.push({ index, row, reason });
      return;
    }
    rowsByKey.set(key, {
      date: row.date,
      service,
      region: typeof row.region === 'string' ? row.region : null,
      requests: row.requests,
      errors: row.errors,
      p95_ms: readOptionalMetric(row, 'p95_ms', issues),
      cost_usd: readOptionalMetric(row, 'cost_usd', issues),
    });
  };

  canonical.forEach((c) => accept(c, c.row.service));

  const canonicalRows = canonical.map((c) => c.row);
  for (const c of nonCanonical) {
    const normalized = c.row.service.trim().toLowerCase();
    const collides = rowsByKey.has(`${normalized}|${c.row.date}`);

    if (!collides) {
      issues.push(issue(c.row, `service name "${c.row.service}" has odd casing`, `renamed to "${normalized}"`));
      accept(c, normalized);
      continue;
    }

    // The name only matches after lowercasing *and* that service already has a row
    // for the day, so this is a labelling mistake, not a casing slip. Merging or
    // reassigning would be a guess; quarantining keeps every total honest.
    const owners = likelyOwners(c.row, rowsByKey, knownServices, canonicalRows);
    const hint = owners.length === 1
      ? `; volume matches ${owners[0]}, which has no row that day`
      : '';
    const reason = `"${c.row.service}" clashes with the existing ${normalized} row for this day${hint}`;
    issues.push(issue(c.row, reason, 'quarantined, not merged or reassigned'));
    quarantined.push({ index: c.index, row: c.row, reason });
  }

  const rows = [...rowsByKey.values()].sort((a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service));

  if (rows.length > 0) {
    const services = [...new Set(rows.map((r) => r.service))].sort();
    const first = rows[0].date;
    const last = rows[rows.length - 1].date;
    for (let date = first; date <= last; date = addDays(date, 1)) {
      for (const service of services) {
        if (!rowsByKey.has(`${service}|${date}`)) {
          issues.push({ date, service, problem: 'no data for this day', action: 'left as a gap, not filled in' });
        }
      }
    }
  }

  return { rows, issues, quarantined };
}

function loadUsage(filePath) {
  const text = fs.readFileSync(filePath, 'utf8');
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`Could not parse ${filePath}: ${err.message}`);
  }
  return cleanRows(raw);
}

module.exports = { cleanRows, loadUsage, isRealDate, addDays, median };
