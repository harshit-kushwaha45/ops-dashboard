'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { loadUsage, isRealDate } = require('./lib/clean');
const metrics = require('./lib/metrics');

const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_FILE = path.join(__dirname, 'data', 'service-usage.json');

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

class BadRequest extends Error {}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function parseQuery(params, services) {
  const service = params.get('service') || null;
  const from = params.get('from') || null;
  const to = params.get('to') || null;

  if (service && !services.includes(service)) {
    throw new BadRequest(`Unknown service "${service}". Known services: ${services.join(', ')}`);
  }
  for (const [name, value] of [['from', from], ['to', to]]) {
    if (value && !isRealDate(value)) throw new BadRequest(`"${name}" must be a date like 2026-10-01, got "${value}"`);
  }
  return { service, from, to, emptyRange: Boolean(from && to && from > to) };
}

function buildSummary(dataset, meta, query) {
  if (query.emptyRange) {
    return { meta, query, kpis: metrics.computeKpis([]), services: [], daily: { dates: [], series: [] }, alerts: [], issues: dataset.issues };
  }
  const inRange = metrics.filterRows(dataset.rows, { from: query.from, to: query.to });
  const selected = metrics.filterRows(inRange, { service: query.service });
  // Alerts compare the 7 days before `to` with the 7 before that, so a short
  // date range still gets a meaningful comparison.
  const history = metrics.filterRows(dataset.rows, { to: query.to });

  return {
    meta,
    query,
    kpis: metrics.computeKpis(selected),
    services: metrics.summarizeServices(inRange),
    daily: metrics.dailyErrorRates(inRange),
    alerts: metrics.detectDegradation(history, { endDate: query.to && query.to < meta.lastDate ? query.to : meta.lastDate }),
    issues: dataset.issues,
  };
}

function sendText(res, status, text, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(text);
}

function serveStatic(req, res, pathname) {
  let relative;
  try {
    relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  } catch {
    sendText(res, 400, 'Bad path');
    return;
  }
  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    sendText(res, 404, 'Not found');
    return;
  }
  fs.readFile(filePath, (err, content) => {
    if (err) {
      sendText(res, 404, 'Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': CONTENT_TYPES[path.extname(filePath)] || 'application/octet-stream' });
    res.end(content);
  });
}

function createServer(dataset) {
  const services = [...new Set(dataset.rows.map((r) => r.service))].sort();
  const meta = {
    services,
    firstDate: dataset.rows.length ? dataset.rows[0].date : null,
    lastDate: dataset.rows.length ? dataset.rows[dataset.rows.length - 1].date : null,
    rowCount: dataset.rows.length,
    quarantinedCount: dataset.quarantined.length,
  };

  return http.createServer((req, res) => {
    if (req.method !== 'GET') {
      sendText(res, 405, 'Method not allowed', { Allow: 'GET' });
      return;
    }
    const url = new URL(req.url, 'http://localhost');

    try {
      if (url.pathname === '/api/usage') {
        const query = parseQuery(url.searchParams, services);
        const rows = query.emptyRange ? [] : metrics.filterRows(dataset.rows, query);
        sendJson(res, 200, { query, count: rows.length, rows });
        return;
      }
      if (url.pathname === '/api/summary') {
        sendJson(res, 200, buildSummary(dataset, meta, parseQuery(url.searchParams, services)));
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'No such endpoint' });
        return;
      }
      serveStatic(req, res, url.pathname);
    } catch (err) {
      if (err instanceof BadRequest) sendJson(res, 400, { error: err.message });
      else sendJson(res, 500, { error: 'Something went wrong on our side' });
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const dataset = loadUsage(DATA_FILE);
  createServer(dataset).listen(port, () => {
    console.log(`Dashboard running at http://localhost:${port} (${dataset.rows.length} rows, ${dataset.issues.length} data issues)`);
  });
}

module.exports = { createServer };
