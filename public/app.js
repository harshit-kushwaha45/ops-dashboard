'use strict';

const state = {
  service: '',
  from: '',
  to: '',
  search: '',
  sortKey: 'errorRate',
  sortDir: 'desc',
};

let summary = null;
let chart = null;
let requestId = 0;

const $ = (id) => document.getElementById(id);

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const count = new Intl.NumberFormat('en-US');

const formatPct = (rate) => (rate === null || rate === undefined ? '—' : `${(rate * 100).toFixed(2)}%`);
const formatMs = (ms) => {
  if (ms === null || ms === undefined) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)} ms`;
};
const formatDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

const MUTED_TEXT = 'text-zinc-500 dark:text-zinc-400';

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const child of [].concat(children)) {
    if (child !== null && child !== undefined) node.append(child);
  }
  return node;
}

const isDark = () => document.documentElement.classList.contains('dark');

function toggleTheme() {
  const next = isDark() ? 'light' : 'dark';
  document.documentElement.classList.toggle('dark', next === 'dark');
  try { localStorage.setItem('theme', next); } catch { /* private mode: the toggle still works for this visit */ }
  if (summary) renderChart();
}

function readUrl() {
  const params = new URLSearchParams(location.search);
  for (const key of ['service', 'from', 'to', 'search']) state[key] = params.get(key) || '';
}

function writeUrl() {
  const params = new URLSearchParams();
  for (const key of ['service', 'from', 'to', 'search']) if (state[key]) params.set(key, state[key]);
  const query = params.toString();
  history.replaceState(null, '', query ? `?${query}` : location.pathname);
}

function showStatus(message, isError = false) {
  const status = $('status');
  status.hidden = !message;
  status.textContent = message || '';
  status.classList.toggle('text-red-600', isError);
  status.classList.toggle('dark:text-red-400', isError);
}

async function load() {
  const id = ++requestId;
  const params = new URLSearchParams();
  for (const key of ['service', 'from', 'to']) if (state[key]) params.set(key, state[key]);

  showStatus('Loading…');
  try {
    const res = await fetch(`/api/summary?${params}`);
    const body = await res.json();
    if (id !== requestId) return;
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    summary = body;
    showStatus('');
    render();
  } catch (err) {
    if (id !== requestId) return;
    showStatus(`Couldn't load data: ${err.message}`, true);
  }
}

function render() {
  renderMeta();
  renderAttention();
  renderKpis();
  renderChart();
  renderTable();
  renderIssues();
}

function renderMeta() {
  const { meta } = summary;
  const select = $('service');
  if (select.options.length === 1) {
    for (const service of meta.services) select.append(el('option', { value: service, textContent: service }));
  }
  select.value = state.service;

  for (const id of ['from', 'to']) {
    $(id).min = meta.firstDate;
    $(id).max = meta.lastDate;
  }
  $('from').value = state.from;
  $('to').value = state.to;
  $('search').value = state.search;

  $('data-range').textContent = meta.firstDate
    ? `Data from ${formatDate(meta.firstDate)} to ${formatDate(meta.lastDate)} · ${meta.services.length} services`
    : 'No data loaded';
}

function describeAlert(alert) {
  const parts = [];
  if (alert.reasons.includes('errors')) {
    parts.push(`errors ${formatPct(alert.recent.errorRate)} (was ${formatPct(alert.previous.errorRate)})`);
  }
  if (alert.reasons.includes('latency')) {
    parts.push(`p95 ${formatMs(alert.recent.p95)} (was ${formatMs(alert.previous.p95)})`);
  }
  return parts.join(', ');
}

const BANNER = {
  neutral: 'rounded-xl border px-4 py-3.5 border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900',
  ok: 'rounded-xl border px-4 py-3.5 border-green-200 bg-green-50 dark:border-green-900/60 dark:bg-green-950/40',
  alert: 'rounded-xl border px-4 py-3.5 border-red-200 bg-red-50 dark:border-red-900/60 dark:bg-red-950/40',
};

function renderAttention() {
  const box = $('attention');
  const { alerts } = summary;
  box.replaceChildren();

  if (summary.query.emptyRange) {
    box.className = BANNER.neutral;
    box.append(
      el('h2', { className: 'font-semibold', textContent: 'Pick a valid date range' }),
      el('p', { className: `text-[13px] ${MUTED_TEXT}`, textContent: '"From" is after "To", so there is nothing to show.' }),
    );
    return;
  }

  if (alerts.length === 0) {
    box.className = BANNER.ok;
    box.append(
      el('h2', { className: 'font-semibold text-green-700 dark:text-green-400', textContent: 'All services normal' }),
      el('p', { className: `text-[13px] ${MUTED_TEXT}`, textContent: 'No service got noticeably worse this week compared to last week.' }),
    );
    return;
  }

  box.className = BANNER.alert;
  const list = el('ul', { className: 'mt-1.5 list-disc space-y-0.5 pl-5' }, alerts.map((alert) => {
    const jump = el('button', {
      type: 'button',
      className: 'cursor-pointer font-medium underline underline-offset-2 hover:text-red-700 dark:hover:text-red-300',
      textContent: alert.service,
    });
    jump.addEventListener('click', () => setFilter({ service: alert.service }));
    return el('li', {}, [jump, ` — ${describeAlert(alert)}`]);
  }));

  const [from, to] = alerts[0].window.recent;
  const [prevFrom, prevTo] = alerts[0].window.previous;
  const heading = alerts.length === 1
    ? 'Needs attention: 1 service is getting worse'
    : `Needs attention: ${alerts.length} services are getting worse`;

  box.append(
    el('h2', { className: 'font-semibold text-red-700 dark:text-red-400', textContent: heading }),
    list,
    el('p', { className: `mt-1.5 text-xs ${MUTED_TEXT}`, textContent: `Comparing ${formatDate(from)}–${formatDate(to)} with ${formatDate(prevFrom)}–${formatDate(prevTo)}.` }),
  );
}

function renderKpis() {
  const { kpis, query } = summary;
  const scope = query.service || 'all services';

  $('kpi-errors').textContent = formatPct(kpis.errorRate);
  $('kpi-errors-note').textContent = kpis.requests ? `${count.format(kpis.requests)} requests, ${scope}` : 'No requests in range';

  $('kpi-slowest-label').textContent = query.service ? 'Median p95 latency' : 'Slowest service (median p95)';
  $('kpi-slowest').textContent = kpis.slowest ? formatMs(kpis.slowest.p95) : '—';
  $('kpi-slowest-note').textContent = kpis.slowest ? kpis.slowest.service : 'No latency data in range';

  $('kpi-cost').textContent = kpis.requests ? usd.format(kpis.totalCost) : '—';
  $('kpi-cost-note').textContent = kpis.costGaps
    ? `${kpis.costGaps} day${kpis.costGaps > 1 ? 's' : ''} left out (bad cost data)`
    : (kpis.requests ? scope : '');
}

function chartPalette() {
  return isDark()
    ? { accent: '#60a5fa', bad: '#f87171', muted: 'rgba(161,161,170,0.35)', text: '#a1a1aa', grid: '#27272a' }
    : { accent: '#2563eb', bad: '#dc2626', muted: 'rgba(113,113,122,0.3)', text: '#71717a', grid: '#e4e4e7' };
}

function renderChart() {
  if (!window.Chart) {
    $('chart-fallback').hidden = false;
    return;
  }
  const { daily, alerts } = summary;
  const colors = chartPalette();
  const flagged = new Set(alerts.map((a) => a.service));
  const highlighted = state.service ? new Set([state.service]) : flagged;

  $('chart-legend').textContent = highlighted.size
    ? `Highlighted: ${[...highlighted].join(', ')}. Other services in grey.`
    : 'All services shown in grey. Pick one to highlight it.';

  const datasets = daily.series.map(({ service, values }) => {
    const isFocus = highlighted.has(service);
    const color = isFocus ? (flagged.has(service) ? colors.bad : colors.accent) : colors.muted;
    return {
      label: service,
      data: values.map((v) => (v === null ? null : v * 100)),
      borderColor: color,
      backgroundColor: color,
      borderWidth: isFocus ? 2.5 : 1,
      pointRadius: 0,
      pointHoverRadius: 3,
      cubicInterpolationMode: 'monotone',
      order: isFocus ? 0 : 1,
    };
  });

  const config = {
    type: 'line',
    data: { labels: daily.dates.map(formatDate), datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'nearest', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y === null ? '—' : ctx.parsed.y.toFixed(2)}%` } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: colors.text, maxTicksLimit: 10 } },
        y: {
          beginAtZero: true,
          grid: { color: colors.grid },
          ticks: { color: colors.text, callback: (v) => `${v}%` },
        },
      },
    },
  };

  if (chart) chart.destroy();
  chart = new window.Chart($('chart'), config);
}

function sortedServices() {
  const term = state.search.trim().toLowerCase();
  const rows = summary.services.filter((s) => !term || s.service.includes(term) || (s.region || '').includes(term));
  const dir = state.sortDir === 'asc' ? 1 : -1;
  return rows.sort((a, b) => {
    const x = a[state.sortKey];
    const y = b[state.sortKey];
    if (x === null || x === undefined) return 1;
    if (y === null || y === undefined) return -1;
    return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir;
  });
}

function renderSortHeaders() {
  document.querySelectorAll('#services-table th[data-sort]').forEach((th) => {
    const active = th.dataset.sort === state.sortKey;
    th.setAttribute('aria-sort', active ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
    th.textContent = active ? `${th.dataset.label} ${state.sortDir === 'asc' ? '↑' : '↓'}` : th.dataset.label;
  });
}

function renderTable() {
  renderSortHeaders();
  const flagged = new Set(summary.alerts.map((a) => a.service));
  const body = $('services-table').querySelector('tbody');
  const rows = sortedServices();

  if (rows.length === 0) {
    body.replaceChildren(el('tr', {}, el('td', { colSpan: 6, className: `py-6 text-center ${MUTED_TEXT}`, textContent: 'No services match.' })));
    return;
  }

  body.replaceChildren(...rows.map((s) => {
    const isFlagged = flagged.has(s.service);
    const isSelected = s.service === state.service;
    const dot = isFlagged ? el('span', { className: 'ml-1.5 inline-block size-1.5 rounded-full bg-red-600 align-middle dark:bg-red-400', title: 'Getting worse' }) : null;

    const tr = el('tr', {
      tabIndex: 0,
      className: [
        'cursor-pointer outline-none hover:bg-zinc-50 focus-visible:bg-zinc-100 dark:hover:bg-zinc-800/60 dark:focus-visible:bg-zinc-800',
        isSelected ? 'bg-zinc-50 shadow-[inset_3px_0_0_var(--color-blue-600)] dark:bg-zinc-800/60 dark:shadow-[inset_3px_0_0_var(--color-blue-400)]' : '',
      ].join(' '),
    }, [
      el('td', { className: 'td text-left' }, [s.service, dot]),
      el('td', { className: `td text-left ${MUTED_TEXT}`, textContent: s.region || '—' }),
      el('td', { className: 'td text-right', textContent: count.format(s.requests) }),
      el('td', { className: `td text-right ${isFlagged ? 'font-semibold text-red-600 dark:text-red-400' : ''}`, textContent: formatPct(s.errorRate) }),
      el('td', { className: 'td text-right', textContent: formatMs(s.p95Median) }),
      el('td', { className: 'td text-right', textContent: usd.format(s.cost) }),
    ]);
    const toggle = () => setFilter({ service: isSelected ? '' : s.service });
    tr.addEventListener('click', toggle);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') toggle(); });
    return tr;
  }));
}

function renderIssues() {
  const { issues } = summary;
  $('issue-count').textContent = issues.length;
  const body = $('issues-table').querySelector('tbody');
  if (issues.length === 0) {
    body.replaceChildren(el('tr', {}, el('td', { colSpan: 4, className: `py-6 text-center ${MUTED_TEXT}`, textContent: 'No problems found in the data.' })));
    return;
  }
  body.replaceChildren(...issues.map((i) => el('tr', {}, [
    el('td', { className: 'td text-left align-top', textContent: i.date ? formatDate(i.date) : '—' }),
    el('td', { className: 'td text-left align-top', textContent: i.service || '—' }),
    el('td', { className: 'td text-left align-top whitespace-normal', textContent: i.problem }),
    el('td', { className: `td text-left align-top whitespace-normal ${MUTED_TEXT}`, textContent: i.action }),
  ])));
}

function setFilter(changes) {
  Object.assign(state, changes);
  writeUrl();
  load();
}

function bindControls() {
  $('service').addEventListener('change', (e) => setFilter({ service: e.target.value }));
  $('from').addEventListener('change', (e) => setFilter({ from: e.target.value }));
  $('to').addEventListener('change', (e) => setFilter({ to: e.target.value }));
  $('reset').addEventListener('click', () => setFilter({ service: '', from: '', to: '', search: '' }));
  $('theme-toggle').addEventListener('click', toggleTheme);

  $('search').addEventListener('input', (e) => {
    state.search = e.target.value;
    writeUrl();
    if (summary) renderTable();
  });

  document.querySelectorAll('#services-table th[data-sort]').forEach((th) => {
    th.classList.add('cursor-pointer', 'select-none', 'hover:text-zinc-900', 'dark:hover:text-zinc-100');
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      state.sortDir = state.sortKey === key && state.sortDir === 'desc' ? 'asc' : 'desc';
      state.sortKey = key;
      renderTable();
    });
  });

  // Follow the OS setting only until the user picks a theme themselves.
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    let saved = null;
    try { saved = localStorage.getItem('theme'); } catch { /* ignore */ }
    if (saved) return;
    document.documentElement.classList.toggle('dark', e.matches);
    if (summary) renderChart();
  });
}

readUrl();
renderSortHeaders();
bindControls();
load();
