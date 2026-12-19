# OPS_DASHBOARD

A one-page operations dashboard for reviewing service health across 30 days of usage data. It is designed to help an operations lead quickly spot degradation, understand overall health and investigate individual services.

## What the dashboard shows

The page is organised around three questions:

1. **Is anything getting worse?** A banner identifies services whose error rate or latency has increased significantly compared with the previous seven-day period.
2. **How are we doing overall?** Summary metrics show the overall error rate, the slowest service and total cost.
3. **Where exactly is the problem?** A daily error-rate chart and a sortable per-service table help narrow down an issue. Selecting a table row focuses the dashboard on that service.

Other features include:

- Filter by service and date range.
- Search services.
- Sort the service table.
- Light and dark themes, using the operating-system preference by default and remembering the user's choice.
- A data-quality section that explains records that were corrected, excluded or quarantined.
- Graceful chart fallback: if the Chart.js CDN is unavailable, the rest of the dashboard remains usable.

## Run locally

**Requirements:** Node.js 20 or newer.

Clone the repository, open its directory, and run:

```bash
npm start
```

Then open [http://localhost:3000](http://localhost:3000).

No `npm install` is needed to run the application. The compiled Tailwind CSS file is committed at `public/styles.css`.

Run the test suite with:

```bash
npm test
```

The test suite contains 25 tests and uses Node's built-in test runner.

### Updating styles

To rebuild the committed CSS after changing the Tailwind source:

```bash
npm install
npm run dev:css
```

`npm run dev:css` watches for changes. For a one-time production CSS build, run:

```bash
npm run build:css
```

The chart uses Chart.js from a CDN. An internet connection is needed for the chart; the dashboard's other features still work offline.

## Project structure

```text
lib/
  clean.js       Load, validate and clean the source JSON
  metrics.js     Pure functions for totals, service summaries,
                 daily series and degradation detection

public/
  ...            Dashboard page, browser-side JavaScript and compiled CSS

src/
  styles.css     Tailwind CSS source, theme configuration and shared classes

test/
  ...            Tests for data cleaning, metrics and API behaviour

server.js        Node HTTP server; cleans the source data at startup
```

The application uses a small Node.js HTTP server and a single-page frontend. It does not require a database: the supplied JSON file is the data source, and the server loads and cleans it once at startup.

## API

### `GET /api/usage`

Returns cleaned usage records.

Supported query parameters:

| Parameter | Description |
| --- | --- |
| `service` | Return records for one service. |
| `from` | Include records on or after this date. |
| `to` | Include records on or before this date. |

Example:

```text
/api/usage?service=search&from=2026-10-20&to=2026-10-30
```

### `GET /api/summary`

Returns the dashboard summary for the selected filters, including KPIs, per-service summaries, the daily chart series, degradation alerts and data-quality issues.

It accepts the same `service`, `from` and `to` query parameters.

An unknown service or malformed date returns `400` with a readable error message. If `from` is later than `to`, the API returns an empty result.

## Data quality decisions

The source data contains several inconsistencies. The cleaner handles them explicitly so that questionable records do not silently distort the dashboard.

| Source issue | Handling | Reason |
| --- | --- | --- |
| The `payments-api` record for 12 October appears twice with identical values. | Keep one copy and drop the duplicate. | Counting both would double-count that service's usage for the day. |
| The `search` record for 9 October has a cost of `-130.28`. | Keep the usage record, set its cost to `null` and exclude it from cost totals. | It could represent a credit or refund, but the actual cost is unknown. Changing the sign would assume a value that is not supported by the data. |
| `p95_ms` is `null` for `media-resize` on 5 October and `auth-api` on 15 October. | Keep each record and omit the missing value from latency calculations; display it as `—`. | The request and error counts are still usable even though latency is unavailable. |
| A `Payments-API` record appears on 19 October, alongside the regular `payments-api` record. Its 588,035 requests and 46 ms p95 resemble `web-gateway`, which has no record that day. | Quarantine the ambiguous record and leave the `web-gateway` date as a gap. | It may be a mislabeled `web-gateway` record, but that cannot be confirmed from the data alone. Including it under either service could produce misleading metrics. |
| The `ledger` record for 25 October is out of date order. | Sort records by date before calculating time-based metrics. | Chart series and comparison windows need chronological ordering. |

The dashboard lists data-quality issues so a reviewer can see what was excluded or adjusted and why.

The cleaner also validates other possible input problems, including invalid dates, non-object rows, missing or non-numeric counts, negative counts, errors greater than requests, and inconsistent service-name casing. Invalid records are quarantined and logged rather than causing the server to fail. A casing variation is normalised when it does not conflict with another record for the same date.

## How degradation is detected

The dashboard compares the selected seven-day period with the seven days immediately before it. A service is flagged when either condition is met:

- Its error rate is at least **1.5 times** the previous period's rate **and** has increased by at least **0.5 percentage points**; or
- Its median p95 latency is at least **1.5 times** the previous period's median.

A service needs at least four days of data in each period to be evaluated.

A few choices are deliberate:

- **Rates, not raw error counts:** traffic is lower on weekends, so raw counts can fall even when reliability gets worse.
- **Weighted error rate:** errors are summed and divided by total requests for the period. This avoids giving a quiet day the same weight as a busy day.
- **Minimum increase:** the 0.5 percentage-point floor avoids alerting on tiny changes such as a rate moving from 0.01% to 0.02%.
- **Median p95:** using the median makes the comparison less sensitive to one unusually bad day.
- **Minimum coverage:** requiring at least four days in both periods avoids making a comparison from too little data.

For the supplied dataset, **search** is the only service flagged. Its error rate increases from **0.84% to 2.70%**, and its median p95 latency increases from **264 ms to 1.10 s**.

## Assumptions

- The latest date present in the dataset is treated as “today” (30 October 2026). Selecting a different `to` date moves the comparison window to that date.
- The seven-day window, 1.5x multiplier and 0.5 percentage-point threshold are sensible starting points for this dataset, not thresholds calibrated against a real incident history.
- Each service is assumed to run in one region. The region is shown in the table, but metrics are not grouped by region.
- The suspected 19 October `Payments-API` mislabel is not corrected automatically because the source data does not prove which service it belongs to.

## Tests

Run:

```bash
npm test
```

The tests cover data cleaning, metric calculations and API behaviour, including the handling of the data issues described above and the degradation alert logic.

## What I would improve next

The first improvement would be to validate records at ingestion rather than waiting until the dashboard loads them. The ambiguous 19 October record should be rejected or sent for review when it is written, and the owner of the source data should confirm whether it belongs to `web-gateway`.

With more time, I would also add:

- KPI changes compared with the previous period.
- Cost per 1,000 requests to make service-efficiency changes easier to spot.
- Weekend shading on the daily chart.

## Deployment

The application can be deployed to a Node.js hosting provider. Add the public deployment URL here once the service is live:

**Live demo:** _Add deployment URL_
