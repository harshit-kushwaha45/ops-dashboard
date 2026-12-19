# Service health: morning view

A one-page dashboard for an operations lead who has ten minutes each morning. It answers three questions, in order:

1. **Is anything getting worse?** A banner at the top names any service whose error rate or latency jumped this week compared with last week.
2. **How are we doing overall?** Three numbers: error rate, slowest service, total cost.
3. **Where exactly?** A daily error-rate chart and a sortable per-service table. Click a row to focus on that service.

![Dashboard](docs/screenshot.png)

## Run it

Needs Node 20 or newer. Running it needs no `npm install`.

```bash
npm start      # http://localhost:3000
npm test       # 25 tests
```

Styling is Tailwind CSS v4. The compiled `public/styles.css` is committed, so the app runs without a build step. To change styles:

```bash
npm install
npm run dev:css    # rebuilds on save (or npm run build:css once)
```

The chart loads Chart.js from a CDN. If you're offline, the chart is skipped and everything else still works.

There's a light/dark toggle in the header. It starts from your OS setting and remembers your choice.

## How it's built

```
lib/clean.js     load + validate + clean the JSON, returns { rows, issues, quarantined }
lib/metrics.js   pure functions: totals, per-service summary, daily series, degradation
server.js        plain Node http server, cleans once at startup
public/          one page, vanilla JS, compiled Tailwind CSS
src/styles.css   Tailwind source (theme, dark variant, a few shared component classes)
test/            node:test, covering cleaning, metrics and the API
```

API:

| Endpoint | What it returns |
|---|---|
| `GET /api/usage?service=&from=&to=` | cleaned rows |
| `GET /api/summary?service=&from=&to=` | KPIs, per-service table, daily series, alerts, data issues |

An unknown service or a malformed date returns `400` with a readable message. A `from` later than `to` returns an empty result rather than an error.

## Data issues I found and what I did

| Issue | What I did | Why |
|---|---|---|
| `payments-api` on 12 Oct appears twice, identical | Dropped the copy | Otherwise that day counts double |
| `search` on 9 Oct has cost `-130.28` | Kept the row, set cost to null, left it out of cost totals | It's probably a refund or credit line, but the real cost is unknown. Flipping the sign would invent a number |
| `p95_ms` is null for `media-resize` 5 Oct and `auth-api` 15 Oct | Kept the rows, left them out of latency figures, shown as "—" | Requests and errors for those days are still valid |
| `Payments-API` on 19 Oct | Quarantined | Lowercased, it clashes with the real `payments-api` row that day. Its numbers (588k requests, 46 ms) look like `web-gateway`, which has no row that day. That's a likely explanation, not a certain one, so it stays out of every total |
| `web-gateway` has no row for 19 Oct | Left as a gap | Same root cause as above |
| Rows are out of date order (`ledger` 25 Oct comes after the 26 Oct rows) | Sorted | Charts and windows depend on order |

Every issue is listed on the page under **Data quality**.

The cleaner also guards against problems this file doesn't have: invalid dates, missing or non-numeric counts, negative counts, errors greater than requests, rows that aren't objects, and casing slips that don't clash with anything (those get renamed). Any such row is quarantined and logged instead of crashing the server.

## How "getting worse" is decided

The last 7 days are compared with the 7 days before them. A service is flagged when:

- its error rate is at least **1.5×** last week's **and** up by at least **0.5 percentage points**, or
- its median p95 is at least **1.5×** last week's.

Some details:
- **Rates, not counts.** Weekends carry about 40% of weekday traffic, so raw error counts drop every Saturday. The rate doesn't.
- **Error rate is summed** (total errors ÷ total requests), not an average of daily rates, so a quiet Sunday doesn't weigh as much as a busy Tuesday.
- **The 0.5 pp floor** stops a service going from 0.01% to 0.02% from setting off an alert.
- **Median p95** instead of the mean, so one bad day doesn't decide the verdict.
- A service needs at least 4 days of data in each window before it's judged.

On this data only **search** is flagged: errors 2.70% vs 0.84%, p95 1.10 s vs 264 ms. The tests check that nothing else is flagged.

## Assumptions

- "Today" is the last date in the data (30 Oct). Choosing a "To" date moves the comparison back to that date.
- The thresholds (1.5×, 0.5 pp, 7 days) are reasonable starting points, not tuned against real incident history.
- Each service runs in one region. The table shows that region, but the data isn't grouped by it.

## One thing I'd change

Validate at ingest, not at read time. The 19 Oct row should have been rejected when it was written, and someone who owns the data should confirm whether it really belongs to `web-gateway`. A dashboard that has to guess at its own inputs will eventually guess wrong.

With more time I'd also add cost per 1,000 requests to spot efficiency changes, and compare each KPI with the previous period.

## Where I stopped

The core and all three stretch goals are done. Not built: KPI change versus the previous period, and weekend shading on the chart.

## How I used Codex

<!-- Write this yourself: what you asked for, what you pushed back on, what you caught. -->
