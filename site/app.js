import { STAGES, STAGE_INDEX, CONFIDENCE_LEVELS, computeBoard, promise, forecastCover, unitsPerKg, addDays, daysBetween } from './engine.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const cf = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumSignificantDigits: 3 });
const n = (v) => nf.format(Math.round(v || 0));
const c = (v) => (Math.abs(v) < 1000 ? n(v) : cf.format(Math.round(v)));
const d = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '—');
const STATUS = {
  ok: { icon: '✓', label: 'Covered' }, low: { icon: '!', label: 'Below safety stock' }, short: { icon: '✕', label: 'Short' },
};
const SEV = { critical: '⛔ Critical', serious: '▲ Serious', warning: '● Warning', info: 'ℹ Info' };

let model;
const state = { minConf: 0.9, includeForecast: true, upside: false, usePool: false };
const skuColor = (sku) => `var(--sku-${(model.skus.findIndex((s) => s.id === sku) % 5) + 1})`;
const skuName = (id) => model.skus.find((s) => s.id === id)?.name || '—';
const opts = () => ({
  minConf: state.minConf, includeForecast: state.includeForecast, usePool: state.usePool,
  forecastConfidences: state.upside ? ['Committed', 'Likely', 'Upside'] : ['Committed', 'Likely'],
});

// ---------- loading (plain or passphrase-protected data) ----------
async function load() {
  let res = await fetch('data.enc.json', { cache: 'no-store' });
  if (!res.ok) {
    res = await fetch('data.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('No data file found. Has the build run?');
    return res.json();
  }
  const enc = await res.json();
  const saved = sessionStorage.getItem('ss-pass');
  if (saved) { try { return await decrypt(enc, saved); } catch { sessionStorage.removeItem('ss-pass'); } }
  return new Promise((resolve) => {
    $('gate').hidden = false;
    $('gate-pass').focus();
    $('gate-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('gate-error').textContent = 'Unlocking…';
      try {
        const data = await decrypt(enc, $('gate-pass').value);
        sessionStorage.setItem('ss-pass', $('gate-pass').value);
        $('gate').hidden = true;
        resolve(data);
      } catch { $('gate-error').textContent = 'That passphrase did not work.'; $('gate-pass').value = ''; $('gate-pass').focus(); }
    });
  });
}
async function decrypt(enc, pass) {
  const ub = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: ub(enc.salt), iterations: enc.iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub(enc.iv) }, key, ub(enc.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}

// ---------- refresh from the page ----------
// Starts the "Refresh dashboard" GitHub job with a token saved in this browser, follows
// the run, then reloads once the republished data is newer than what is on screen.
const REPO = 'DevNarang/zc-serviceability';
const WF_API = `https://api.github.com/repos/${REPO}/actions/workflows/refresh.yml`;
const TOKEN_KEY = 'ss-gh-token';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let refreshing = false;
const setStatus = (html) => { $('refresh-status').innerHTML = html; };
const showForget = () => { $('refresh-forget').hidden = !localStorage.getItem(TOKEN_KEY); };

async function gh(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY)}` },
  });
  if ([401, 403, 404].includes(res.status)) throw Object.assign(new Error('token refused'), { tokenRefused: true });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return res.status === 204 ? null : res.json();
}

async function latestGeneratedAt() {
  const res = await fetch(`data.enc.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) { const r2 = await fetch(`data.json?t=${Date.now()}`, { cache: 'no-store' }); return r2.ok ? (await r2.json()).generatedAt : null; }
  const pass = sessionStorage.getItem('ss-pass');
  return pass ? (await decrypt(await res.json(), pass)).generatedAt : null;
}

async function startRefresh() {
  if (refreshing) return;
  if (!localStorage.getItem(TOKEN_KEY)) { $('refresh-setup').hidden = false; $('token-input').focus(); return; }
  refreshing = true;
  $('refresh-btn').disabled = true;
  const shownAt = model.generatedAt;
  try {
    setStatus('Starting the refresh…');
    const before = await gh(`${WF_API}/runs?per_page=1`);
    const lastId = before.workflow_runs[0]?.id || 0;
    await gh(`${WF_API}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
    const t0 = Date.now();
    let done = false;
    while (!done && Date.now() - t0 < 10 * 60 * 1000) {
      await sleep(5000);
      const secs = Math.round((Date.now() - t0) / 1000);
      // Newest run since the click: a later run (e.g. the hourly one) may replace ours.
      const run = (await gh(`${WF_API}/runs?per_page=5`)).workflow_runs.filter((r) => r.id > lastId).sort((a, b) => b.id - a.id)[0];
      if (!run) setStatus(`Waiting for GitHub to start the job… ${secs}s`);
      else if (run.status !== 'completed' || run.conclusion === 'cancelled') setStatus(`Reading Airtable and rebuilding… ${secs}s (usually 1–2 minutes)`);
      else if (run.conclusion === 'success') done = true;
      else throw Object.assign(new Error('job failed'), { runUrl: run.html_url });
    }
    if (!done) throw new Error('it is taking longer than 10 minutes');
    setStatus('Loading the new data…');
    for (let i = 0; i < 12; i++) {
      const at = await latestGeneratedAt().catch(() => null);
      if (at && at !== shownAt) break;
      await sleep(5000);
    }
    location.reload();
  } catch (e) {
    if (e.tokenRefused) {
      localStorage.removeItem(TOKEN_KEY);
      showForget();
      setStatus('');
      $('token-error').textContent = 'GitHub refused the saved token. It may have expired, or it lacks Actions: Read and write on zc-serviceability. Paste a new one.';
      $('refresh-setup').hidden = false;
    } else if (e.runUrl) {
      setStatus(`The refresh failed. <a href="${esc(e.runUrl)}" target="_blank" rel="noopener">See what went wrong on GitHub</a>.`);
    } else {
      setStatus(`Could not refresh: ${esc(e.message)}.`);
    }
  } finally {
    refreshing = false;
    $('refresh-btn').disabled = false;
  }
}

// Links to a folded section (menu, cards) open it.
function wireFolds() {
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href^="#"]');
    const sec = a && document.getElementById(a.getAttribute('href').slice(1));
    sec?.querySelector?.('details.fold')?.setAttribute('open', '');
  });
}

function wireRefresh() {
  showForget();
  $('refresh-btn').addEventListener('click', startRefresh);
  $('refresh-close').addEventListener('click', () => { $('refresh-setup').hidden = true; });
  $('refresh-forget').addEventListener('click', () => { localStorage.removeItem(TOKEN_KEY); showForget(); setStatus('Token removed from this browser.'); });
  $('token-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = $('token-input').value.trim();
    $('token-input').value = '';
    if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(t)) { $('token-error').textContent = 'That does not look like a GitHub token (it should start with github_pat_).'; return; }
    localStorage.setItem(TOKEN_KEY, t);
    $('token-error').textContent = '';
    $('refresh-setup').hidden = true;
    showForget();
    startRefresh();
  });
}

// ---------- tooltip ----------
const tip = $('tip');
document.addEventListener('mousemove', (e) => {
  const t = e.target.closest?.('[data-tip]');
  if (!t) { tip.hidden = true; return; }
  tip.innerHTML = t.dataset.tip;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = `${Math.min(e.clientX + 14, innerWidth - r.width - 8)}px`;
  tip.style.top = `${Math.min(e.clientY + 14, innerHeight - r.height - 8)}px`;
});
const tipRows = (rows) => rows.map(([k, v]) => `<div class="r"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');

// ---------- render ----------
function render() {
  const o = opts();
  const board = computeBoard(model, o);
  renderKpis(board);
  renderBoard(board);
  renderPipeline();
  renderPool();
  renderDemand();
  renderLots();
  renderInventory();
  renderAlerts();
  renderHistory();
  if ($('promise-result').dataset.active) runPromise();
}

function firstShort(row, weeks) {
  const i = row.projected.findIndex((v, w) => w < weeks.length && v < 0);
  return i >= 0 ? weeks[i] : null;
}

function renderKpis(board) {
  const crit = model.alerts.filter((a) => a.severity === 'critical' || a.severity === 'serious').length;
  const html = board.rows.map((r) => {
    const fgNow = model.supply.filter((s) => s.sku === r.sku.id && (s.stage === 'fg_wh' || s.stage === 'fg_conv')).reduce((a, s) => a + s.units, 0);
    const wh = model.supply.filter((s) => s.sku === r.sku.id && s.stage === 'fg_wh').reduce((a, s) => a + s.units, 0);
    const openPos = model.demand.filter((x) => x.sku === r.sku.id && x.type === 'po').sort((a, b) => (a.date < b.date ? -1 : 1));
    const open = openPos.reduce((a, x) => a + x.qty, 0);
    const shortPo = (po) => String(po).replace(/^.*PO-/i, 'PO ');
    const poLines = openPos.slice(0, 4).map((p) => `<div class="row sub"><span>${esc(shortPo(p.po))} · due ${d(p.date)}${p.assumedDate ? ' (est.)' : ''}${p.overdue ? ' <span class="pill short">✕ late</span>' : ''}</span><b>${n(p.qty)}</b></div>`).join('')
      + (openPos.length > 4 ? `<div class="row sub"><a href="#demand">+${openPos.length - 4} more →</a></div>` : '');
    const short = firstShort(r, board.weeks);
    const st = short ? 'short' : r.status.slice(0, board.weeks.length).includes('low') ? 'low' : 'ok';
    const statusText = short ? `Short from week of ${d(short)}` : st === 'low' ? 'Dips below safety stock' : `Covered for ${board.weeks.length} weeks`;
    return `<article class="kpi">
      <div class="name"><span class="dot" style="background:${skuColor(r.sku.id)}"></span>${esc(r.sku.name)} <span class="lbl">${esc(r.sku.code)}</span></div>
      <div class="big">${n(fgNow)}</div><div class="lbl">finished boxes in stock</div>
      <div class="row"><span>At warehouse</span><b>${n(wh)}</b></div>
      <div class="row"><span>At convertors</span><b>${n(fgNow - wh)}</b></div>
      <div class="row"><span>Open POs</span><b>${n(open)}</b></div>${poLines}
      <div class="row"><span class="pill ${st}">${STATUS[st].icon} ${esc(statusText)}</span></div>
    </article>`;
  }).join('');
  $('kpis').innerHTML = html + `<article class="kpi">
      <div class="name">Data health</div>
      <div class="big">${crit}</div><div class="lbl">critical / serious issues in the source data</div>
      <div class="row"><span>All issues</span><b>${model.alerts.length}</b></div>
      <div class="row"><a href="#health">See what to fix →</a></div>
    </article>`;
}

function renderBoard(board) {
  const { weeks, rows } = board;
  const head = `<thead><tr><th class="sku">SKU</th>${weeks.map((w, i) => `<th>${i === 0 ? 'This wk' : 'Wk of'}<br>${d(w)}</th>`).join('')}<th>Later</th></tr></thead>`;
  const body = rows.map((r) => {
    const cells = r.projected.map((v, w) => {
      const st = r.status[w];
      const label = w === weeks.length ? 'Beyond horizon' : `Week of ${d(weeks[w])}`;
      const tipHtml = `<b>${esc(r.sku.name)} · ${esc(label)}</b>` + tipRows([
        ['Supply landing', n(r.supply[w])], ['Open POs due', n(r.firm[w])], ['Forecast', n(r.forecast[w])],
        ['Projected position', n(v)], ['Status', STATUS[st].label],
      ]);
      return `<td class="cell ${st}" data-tip="${esc(tipHtml)}"><span>${STATUS[st].icon} ${c(v)}</span></td>`;
    }).join('');
    const pool = state.usePool ? `<tr class="sub"><td class="sku">+ from flexible pool</td>${r.poolCum.map((v) => `<td class="cell pool"><span>${v ? '+' + c(v) : '·'}</span></td>`).join('')}</tr>` : '';
    return `<tr><td class="sku"><span class="dot" style="background:${skuColor(r.sku.id)}"></span> ${esc(r.sku.name)}</td>${cells}</tr>${pool}`;
  }).join('');
  $('board-table').innerHTML = head + `<tbody>${body}</tbody>`;
  $('board-legend').innerHTML = Object.entries(STATUS).map(([k, v]) => `<span class="pill ${k}">${v.icon} ${v.label}</span>`).join('') +
    `<span>Counting: <b>${esc(CONFIDENCE_LEVELS.find((l) => l.value === state.minConf)?.label)}</b>${state.includeForecast ? ' · forecast reserved' : ' · forecast ignored'}${state.usePool ? ' · pool row shows extra units if unassigned paper is made into this SKU (shared across SKUs)' : ''}</span>`;
}

function renderPipeline() {
  const shown = STAGES.filter((s) => s.conf >= state.minConf || true);
  const rows = model.skus.map((sku) => {
    const by = STAGES.map((s) => model.supply.filter((x) => x.sku === sku.id && x.stage === s.key).reduce((a, x) => a + x.units, 0));
    return { sku, by, total: by.reduce((a, b) => a + b, 0) };
  });
  const max = Math.max(1, ...rows.map((r) => r.total));
  $('pipe-chart').innerHTML = rows.map((r) => `<div class="hbar">
      <div class="lab"><span class="dot" style="background:${skuColor(r.sku.id)}"></span>${esc(r.sku.name)}</div>
      <div class="track" style="width:${(r.total / max) * 100}%">${r.by.map((v, i) => v > 0 ? `<div class="seg" style="flex:${v};background:var(--st-${i + 1})" data-tip="${esc(`<b>${esc(r.sku.name)}</b>` + tipRows([[STAGES[i].label, n(v) + ' units'], ['Counted at', Math.round(STAGES[i].conf * 100) + '% confidence']]))}"></div>` : '').join('')}</div>
      <div class="tot">${n(r.total)}</div></div>`).join('');
  $('pipe-legend').innerHTML = shown.map((s, i) => `<span><span class="sw" style="background:var(--st-${i + 1})"></span>${esc(s.label)}</span>`).join('');
}

function renderPool() {
  const items = [...model.pool].sort((a, b) => STAGE_INDEX[a.stage] - STAGE_INDEX[b.stage] || (a.ready < b.ready ? -1 : 1));
  if (!items.length) { $('pool-table').innerHTML = '<tr><td class="empty">No unassigned paper.</td></tr>'; return; }
  const skuHeads = model.skus.map((s) => `<th class="n">≈ ${esc(s.name)}</th>`).join('');
  const rows = items.map((it) => `<tr><td>${esc(STAGES[STAGE_INDEX[it.stage]].label)}</td><td>${esc(it.ref)}</td><td>${esc(it.facility || '—')}</td><td>${esc(it.size || 'any')}</td>
      <td class="n">${n(it.kg)}</td><td>${d(it.ready)}</td><td class="n">${Math.round(it.conf * 100)}%</td>
      ${model.skus.map((s) => { const u = unitsPerKg(model, s, it.size); return `<td class="n">${u ? c(it.kg * u) : '—'}</td>`; }).join('')}</tr>`).join('');
  const tot = items.reduce((a, x) => a + x.kg, 0);
  $('pool-table').innerHTML = `<thead><tr><th>Stage</th><th>Ref</th><th>Where</th><th>Sheet size</th><th class="n">Net kg</th><th>Could be FG by</th><th class="n">Confidence</th>${skuHeads}</tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td colspan="4"><b>Total</b> (each SKU column assumes all of it goes to that SKU)</td><td class="n"><b>${n(tot)}</b></td><td colspan="${2 + model.skus.length}"></td></tr></tfoot>`;
}

function renderDemand() {
  const pos = model.demand.filter((x) => x.type === 'po').sort((a, b) => (a.date < b.date ? -1 : 1));
  $('po-table').innerHTML = pos.length ? `<thead><tr><th>PO</th><th>SKU</th><th class="n">Open qty</th><th>Required</th><th>City</th></tr></thead><tbody>${pos.map((p) => `<tr>
      <td>${esc(p.po)}</td><td><span class="dot" style="background:${skuColor(p.sku)}"></span> ${esc(skuName(p.sku))}</td><td class="n">${n(p.qty)}</td>
      <td>${d(p.date)} ${p.overdue ? '<span class="pill short">✕ overdue</span>' : ''}${p.assumedDate ? ' <span class="pill muted">assumed</span>' : ''}</td><td>${esc(p.city || '—')}</td></tr>`).join('')}</tbody>`
    : '<tr><td class="empty">No open PO lines. Sales logs new POs through the "New Customer PO" form.</td></tr>';
  renderForecastGrid();
}

// Forecast as an SKU x month grid: the big number is what still has to arrive as POs;
// the bar shows how much of that month's forecast is already on POs.
function renderForecastGrid() {
  const grid = model.forecastGrid || [];
  if (!grid.length) {
    $('fc-hint').textContent = '';
    $('fc-table').innerHTML = '<tr><td class="empty">No forecast entered. Sales adds it through the "Sales Forecast" form.</td></tr>';
    return;
  }
  const months = [...new Set(grid.map((g) => g.month))].sort();
  const skus = model.skus.filter((s) => grid.some((g) => g.sku === s.id));
  const at = (sku, m) => grid.find((g) => g.sku === sku && g.month === m);
  const monthLabel = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const sum = (rows) => rows.reduce((a, g) => ({ gross: a.gross + g.gross, onPo: a.onPo + g.onPo, open: a.open + g.open,
    byConfidence: Object.fromEntries(['Committed', 'Likely', 'Upside'].map((k) => [k, a.byConfidence[k] + g.byConfidence[k]])) }),
    { gross: 0, onPo: 0, open: 0, byConfidence: { Committed: 0, Likely: 0, Upside: 0 } });
  const onlyCommitted = grid.every((g) => g.byConfidence.Likely === 0 && g.byConfidence.Upside === 0);
  const cell = (g, title, color) => {
    if (!g || !g.gross) return '<td class="n fcell"><span class="of">—</span></td>';
    const share = g.onPo / g.gross;
    const conf = ['Likely', 'Upside'].filter((k) => g.byConfidence[k] > 0).map((k) => `incl. ${c(g.byConfidence[k])} ${k}`).join(', ');
    const tip = `<b>${esc(title)}</b>` + tipRows([
      ...['Committed', 'Likely', 'Upside'].filter((k) => g.byConfidence[k] > 0).map((k) => [`Forecast (${k})`, n(g.byConfidence[k])]),
      ['Already on POs', n(g.onPo)], ['Not yet on PO', n(g.open)]]);
    return `<td class="n fcell" data-tip="${esc(tip)}">
      <b>${g.open > 0 ? n(g.open) : '<span class="pill ok">✓ all on PO</span>'}</b>
      <div class="meter" role="img" aria-label="${Math.round(share * 100)}% of forecast on POs"><span style="width:${share * 100}%;background:${color}"></span></div>
      <span class="of">of ${c(g.gross)}${g.onPo > 0 && g.open > 0 ? ` · ${Math.round(share * 100)}% on PO` : ''}${conf ? ` · ${esc(conf)}` : ''}</span></td>`;
  };
  // Second line per SKU: if all of the forecast turns into orders, how much of what is
  // still to ship is covered by stock and lots in process (the "Count supply" setting).
  const cover = forecastCover(model, { minConf: state.minConf });
  const level = CONFIDENCE_LEVELS.find((l) => l.value === state.minConf)?.label.split(' — ')[1] || 'stock and lots in process';
  const coverOf = (skuIds, ms) => {
    const t = { gross: 0, dispatched: 0, openPo: 0, need: 0, covered: 0, late: 0, short: 0, byStage: {} };
    for (const id of skuIds) for (const m of ms) {
      const x = cover.cells.get(`${id}|${m}`);
      if (!x) continue;
      for (const k of ['gross', 'dispatched', 'openPo', 'need', 'covered', 'late', 'short']) t[k] += x[k];
      for (const [st, q] of Object.entries(x.byStage)) t.byStage[st] = (t.byStage[st] || 0) + q;
    }
    return t;
  };
  const coverCell = (x, title, color, spare) => {
    if (!x.need && !x.dispatched) return '<td class="n fcell"><span class="of">—</span></td>';
    const total = x.dispatched + x.need;
    const share = total ? (x.dispatched + x.covered) / total : 1;
    const head = x.short > 0.5 ? `<span class="pill short">✕ short ${n(x.short)}</span>`
      : x.late > 0.5 ? `<span class="pill low">! ${n(x.late)} ready late</span>`
      : !x.need ? '<span class="pill ok">✓ all shipped</span>'
      : '<span class="pill ok">✓ covered</span>';
    const tip = `<b>${esc(title)}</b>` + tipRows([
      ['Forecast (all assumed ordered)', n(x.gross)],
      ...(x.dispatched ? [['Already dispatched', n(x.dispatched)]] : []),
      ...(x.openPo ? [['Open POs', n(x.openPo)]] : []),
      ['Still to ship', n(x.need)],
      ...STAGES.filter((st) => x.byStage[st.key] > 0.5).map((st) => [`Covered by ${st.label.toLowerCase()}`, n(x.byStage[st.key])]),
      ...(x.late > 0.5 ? [['…of which ready after the month ends', n(x.late)]] : []),
      ['Not covered yet', n(x.short)],
      ...(spare != null ? [['Left over after all months', n(spare)]] : [])]);
    return `<td class="n fcell" data-tip="${esc(tip)}">
      <b>${head}</b>
      <div class="meter" role="img" aria-label="${Math.round(share * 100)}% covered"><span style="width:${Math.min(1, share) * 100}%;background:${color}"></span></div>
      <span class="of">${x.need ? `${Math.round((x.covered / x.need) * 100)}% covered · ${c(x.covered)} of ${c(x.need)}` : 'nothing left to ship'}${x.dispatched ? ` · ${c(x.dispatched)} sent` : ''}</span></td>`;
  };
  const allIds = skus.map((s) => s.id);
  const spareOf = (ids) => ids.reduce((a, id) => a + (cover.spare.get(id) || 0), 0);
  $('fc-hint').textContent = `For each SKU, the first line is forecast not on a PO yet; its bar shows how much of the month's forecast is already on POs. The second line assumes the whole forecast turns into orders and shows how much of what is still to ship is already covered by ${level} (change this with "Count supply that is" at the top). Stock is used for the earliest month first; open POs are counted inside their month.${onlyCommitted ? ' All forecast lines are Committed.' : ''}`;
  const totalColor = 'var(--ink-2)';
  const coverLabel = '<td class="sub-label">↳ covered by stock + lots</td>';
  $('fc-table').innerHTML = `<thead><tr><th>SKU</th>${months.map((m) => `<th class="n">${esc(monthLabel(m))}</th>`).join('')}<th class="n">Total</th></tr></thead>
    ${skus.map((s) => `<tbody class="fc-sku"><tr><td><span class="dot" style="background:${skuColor(s.id)}"></span> ${esc(s.name)}</td>
      ${months.map((m) => cell(at(s.id, m), `${s.name} · ${monthLabel(m)}`, skuColor(s.id))).join('')}
      ${cell(sum(grid.filter((g) => g.sku === s.id)), `${s.name} · all months`, skuColor(s.id))}</tr>
      <tr class="cover">${coverLabel}${months.map((m) => coverCell(coverOf([s.id], [m]), `${s.name} · ${monthLabel(m)} · cover`, skuColor(s.id))).join('')}
      ${coverCell(coverOf([s.id], months), `${s.name} · all months · cover`, skuColor(s.id), spareOf([s.id]))}</tr></tbody>`).join('')}
    <tfoot><tr><td>All SKUs</td>${months.map((m) => cell(sum(grid.filter((g) => g.month === m)), `All SKUs · ${monthLabel(m)}`, totalColor)).join('')}
      ${cell(sum(grid), 'All SKUs · all months', totalColor)}</tr>
      <tr class="cover">${coverLabel}${months.map((m) => coverCell(coverOf(allIds, [m]), `All SKUs · ${monthLabel(m)} · cover`, totalColor)).join('')}
      ${coverCell(coverOf(allIds, months), 'All SKUs · all months · cover', totalColor, spareOf(allIds))}</tr></tfoot>`;
}

function renderLots() {
  const lots = model.lots.filter((l) => !l.completed || l.remaining > 0).sort((a, b) => (a.planned || '9') < (b.planned || '9') ? -1 : 1);
  // One block per SKU (in the usual SKU order), each with a subtotal row.
  const groups = [...model.skus.map((s) => ({ name: s.name, color: skuColor(s.id), rows: lots.filter((l) => l.sku === s.id) })),
    { name: 'No output SKU', color: 'var(--ink-2)', rows: lots.filter((l) => !l.sku) }].filter((g) => g.rows.length);
  const lotRow = (l) => `<tr>
      <td>${esc(l.code)}</td><td>${esc(l.convertor)}</td><td>${esc(l.status)}</td><td class="n">${n(l.sheets)}</td><td class="n">${n(l.expectedNet)}</td><td class="n">${n(l.done)}</td><td class="n"><b>${n(l.remaining)}</b></td>
      <td>${d(l.planned)}${l.plannedAssumed ? ' <span class="pill muted">est.</span>' : ''} ${l.overdue ? `<span class="pill short">✕ ${l.daysLate}d late</span>` : ''}</td></tr>`;
  const sumOf = (rows, k) => rows.reduce((a, l) => a + (l[k] || 0), 0);
  $('lot-table').innerHTML = lots.length ? `<thead><tr><th>Lot</th><th>Convertor</th><th>Status</th><th class="n">Sheets in</th><th class="n">Expected units (net)</th><th class="n">Already FG</th><th class="n">Still to come</th><th>Expected</th></tr></thead>${groups.map((g) => `<tbody>
      <tr class="group"><td colspan="3"><span class="dot" style="background:${g.color}"></span> ${esc(g.name)} <span class="sub">· ${g.rows.length} lot${g.rows.length > 1 ? 's' : ''}${g.rows.some((l) => l.overdue) ? ` · ${g.rows.filter((l) => l.overdue).length} late` : ''}</span></td>
      <td class="n">${n(sumOf(g.rows, 'sheets'))}</td><td class="n">${n(sumOf(g.rows, 'expectedNet'))}</td><td class="n">${n(sumOf(g.rows, 'done'))}</td><td class="n">${n(sumOf(g.rows, 'remaining'))}</td><td></td></tr>
      ${g.rows.map(lotRow).join('')}</tbody>`).join('')}`
    : '<tr><td class="empty">No open conversion lots.</td></tr>';
  const sl = model.sheetLots.filter((s) => s.open);
  $('sheet-table').innerHTML = sl.length ? `<thead><tr><th>Lot</th><th>Status</th><th>Size</th><th class="n">Sheets made</th><th class="n">Sent to convertors</th><th class="n">Remaining</th><th>Sheeted on</th><th>Assigned SKU</th></tr></thead><tbody>${sl.map((s) => `<tr>
      <td>${esc(s.lot)}</td><td>${esc(s.status)}</td><td>${esc(s.size || '—')}</td><td class="n">${n(s.made)}</td><td class="n">${n(s.sent)}</td>
      <td class="n">${s.remaining < 0 ? `<span class="pill short">✕ ${n(s.remaining)}</span>` : (!s.made && s.expected) ? `<span class="pill muted">≈${n(s.expected)}${s.expectedFromMtn ? ' (from MTN weight)' : ''} due ${d(s.due)}</span>` : n(s.remaining)}</td><td>${d(s.sheetedOn)}${s.sheetedOn && daysBetween(s.sheetedOn, model.today) > model.params.agedSheetDays ? ` <span class="pill low">! ${daysBetween(s.sheetedOn, model.today)}d old</span>` : ''}</td>
      <td>${s.sku ? esc(skuName(s.sku)) : '<span class="pill muted">unassigned</span>'}</td></tr>`).join('')}</tbody>`
    : '<tr><td class="empty">Nothing waiting at the sheeter: every sheeted lot has gone to a convertor.</td></tr>';
}

function renderAlerts() {
  $('alerts').innerHTML = model.alerts.length ? model.alerts.map((a) => `<li><span class="sev ${a.severity}">${SEV[a.severity]}</span><span class="area">${esc(a.area)}</span><span>${esc(a.message)}</span></li>`).join('')
    : '<li><span class="sev info">✓ Clean</span><span></span><span>No data issues found.</span></li>';
  const counts = ['critical', 'serious', 'warning', 'info'].map((k) => [k, model.alerts.filter((a) => a.severity === k).length]).filter(([, v]) => v);
  $('health-count').textContent = counts.length ? counts.map(([k, v]) => `${SEV[k].split(' ')[0]} ${v} ${k}`).join(' · ') : '✓ No data issues';
}

function renderInventory() {
  const stock = model.fgStock || [];
  const skus = model.skus;
  const byFac = new Map();
  for (const r of stock) {
    const f = byFac.get(r.facility) || { name: r.facility, type: r.facilityType, cells: new Map(), last: null };
    f.cells.set(r.sku, r);
    if (r.lastMove && (!f.last || r.lastMove > f.last)) f.last = r.lastMove;
    byFac.set(r.facility, f);
  }
  const total = (f) => [...f.cells.values()].reduce((a, r) => a + r.qty, 0);
  const facs = [...byFac.values()];
  const shown = facs.filter((f) => [...f.cells.values()].some((r) => Math.abs(r.qty) > 0.5))
    .sort((a, b) => (a.type === 'Warehouse' ? 0 : 1) - (b.type === 'Warehouse' ? 0 : 1) || total(b) - total(a));
  const empty = facs.length - shown.length;
  const cell = (f, sku) => {
    const r = f.cells.get(sku.id);
    if (!r || Math.abs(r.qty) <= 0.5) return '<td class="n"><span class="of">—</span></td>';
    const tip = `<b>${esc(sku.name)} at ${esc(f.name)}</b>` + tipRows([...r.byLot.map((l) => [l.lot, n(l.qty)]), ['Last movement', d(r.lastMove)]]);
    return `<td class="n" data-tip="${esc(tip)}">${r.qty < 0 ? `<span class="pill short">✕ ${n(r.qty)}</span>` : n(r.qty)}</td>`;
  };
  if (!shown.length) {
    $('inv-table').innerHTML = '<tr><td class="empty">No finished boxes on hand anywhere, according to the FG_Movements ledger.</td></tr>';
    $('inv-note').textContent = '';
    $('inv-summary').textContent = 'No boxes on hand';
    return;
  }
  const colTotal = (sku) => shown.reduce((a, f) => a + (f.cells.get(sku.id)?.qty || 0), 0);
  $('inv-table').innerHTML = `<thead><tr><th>Location</th><th>Type</th>${skus.map((s) => `<th class="n"><span class="dot" style="background:${skuColor(s.id)}"></span> ${esc(s.name)}</th>`).join('')}<th class="n">Total</th><th>Last movement</th></tr></thead>
    <tbody>${shown.map((f) => `<tr><td>${esc(f.name)}</td><td><span class="pill muted">${esc(f.type || '—')}</span></td>${skus.map((s) => cell(f, s)).join('')}<td class="n"><b>${n(total(f))}</b></td><td>${d(f.last)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="2">All locations</td>${skus.map((s) => `<td class="n">${n(colTotal(s))}</td>`).join('')}<td class="n">${n(skus.reduce((a, s) => a + colTotal(s), 0))}</td><td></td></tr></tfoot>`;
  const allBoxes = shown.reduce((a, f) => a + total(f), 0);
  $('inv-summary').textContent = `${n(allBoxes)} boxes at ${shown.length} location${shown.length > 1 ? 's' : ''} · ${skus.map((s) => `${s.name} ${n(colTotal(s))}`).join(' · ')}`;
  $('inv-note').textContent = empty ? `${empty} other location${empty > 1 ? 's' : ''} in the ledger hold${empty > 1 ? '' : 's'} no boxes right now.` : '';
}

function renderHistory() {
  const h = [...model.history].sort((a, b) => (a.dispatchDate || '') < (b.dispatchDate || '') ? 1 : -1);
  const bySku = model.skus.map((s) => { const xs = h.filter((x) => x.sku === s.id && x.days != null).map((x) => x.days); return { s, avg: xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null, max: xs.length ? Math.max(...xs) : null, nLines: xs.length }; });
  $('hist-table').innerHTML = `<thead><tr><th>SKU</th><th class="n">Lines</th><th class="n">Avg days PO → dispatch</th><th class="n">Slowest</th></tr></thead><tbody>${bySku.map((x) => `<tr><td><span class="dot" style="background:${skuColor(x.s.id)}"></span> ${esc(x.s.name)}</td><td class="n">${x.nLines}</td><td class="n">${x.avg == null ? '—' : x.avg.toFixed(1)}</td><td class="n">${x.max ?? '—'}</td></tr>`).join('')}</tbody>`;
  renderYield();
}

function renderYield() {
  const ys = model.yieldLots || [];
  const f1 = (v) => (v == null ? '—' : v.toFixed(1));
  const pct = (v) => `${Math.round(v * 100)}%`;
  const rows = model.skus.map((s) => {
    const good = ys.filter((y) => y.sku === s.id && !y.suspect);
    if (!good.length) return { s, n: 0 };
    const boxes = good.reduce((a, y) => a + y.boxes, 0);
    const kg = good.reduce((a, y) => a + y.kg, 0);
    const ideal = good.reduce((a, y) => a + y.kg * y.best, 0);
    const low = good.reduce((a, y) => (y.perKg < a.perKg ? y : a));
    const high = good.reduce((a, y) => (y.perKg > a.perKg ? y : a));
    return { s, n: good.length, avg: boxes / kg, low, high, yieldPct: boxes / ideal, kg };
  });
  $('yield-sku').innerHTML = `<thead><tr><th>SKU</th><th class="n">Lots</th><th class="n">Coated paper used</th><th class="n">Average boxes/kg</th><th class="n">Lowest</th><th class="n">Highest</th><th class="n">Yield vs best possible</th></tr></thead><tbody>${rows.map((r) => `<tr>
      <td><span class="dot" style="background:${skuColor(r.s.id)}"></span> ${esc(r.s.name)}</td>
      ${r.n ? `<td class="n">${r.n}</td><td class="n">${n(r.kg)} kg</td><td class="n"><b>${f1(r.avg)}</b></td>
      <td class="n" data-tip="${esc(`<b>${esc(r.low.code)}</b>`)}">${f1(r.low.perKg)}</td><td class="n" data-tip="${esc(`<b>${esc(r.high.code)}</b>`)}">${f1(r.high.perKg)}</td><td class="n">${pct(r.yieldPct)}</td>`
        : '<td class="n">0</td><td class="n" colspan="5"><span class="pill muted">no completed lot yet</span></td>'}</tr>`).join('')}</tbody>`;
  const lots = [...ys].sort((a, b) => (b.completedOn || '').localeCompare(a.completedOn || ''));
  $('yield-lots').innerHTML = lots.length ? `<thead><tr><th>Lot</th><th>SKU</th><th>Convertor</th><th>Completed</th><th class="n">Coated paper</th><th class="n">Sheets</th><th class="n">Boxes</th><th class="n">Boxes/kg</th><th class="n">Yield</th><th>Dispatched on</th></tr></thead><tbody>${lots.map((y) => `<tr>
      <td>${esc(y.code)}</td><td><span class="dot" style="background:${skuColor(y.sku)}"></span> ${esc(skuName(y.sku))}</td><td>${esc(y.convertor)}</td><td>${d(y.completedOn)}</td>
      <td class="n">${n(y.kg)} kg</td><td class="n">${n(y.sheets)}</td><td class="n">${n(y.boxes)}</td><td class="n"><b>${f1(y.perKg)}</b></td>
      <td class="n" data-tip="${esc(`<b>${esc(y.code)}</b>` + tipRows([['Boxes per kg', f1(y.perKg)], ['Best possible', f1(y.best)], ['Boxes per sheet', (y.boxes / y.sheets).toFixed(2)], ['Ups for this SKU', String(model.skus.find((s) => s.id === y.sku)?.ups ?? '—')]]) + (y.suspect ? '<div>Left out of the averages: check Actual Units or Ups per Sheet.</div>' : ''))}">${y.suspect ? `<span class="pill low">! ${pct(y.yieldPct)} check entry</span>` : pct(y.yieldPct)}</td>
      <td>${y.pos.length ? y.pos.map((p) => `${esc(p.po)} <span class="sub">(${n(p.qty)})</span>`).join('<br>') : '<span class="sub">no PO allocation</span>'}</td></tr>`).join('')}</tbody>`
    : '<tr><td class="empty">No completed conversion lot can be traced back to its MTN reel weight yet.</td></tr>';
}


function renderParams() {
  const p = model.params;
  const rows = [
    ['Transit days between sites (when Facilities has none)', p.transitDays], ['Convertor lead time, days (default)', p.convertorLeadDays],
    ['Convertor wastage (default)', `${p.convertorWastage * 100}%`], ['Sheeter wastage (default)', `${p.sheeterWastage * 100}%`],
    ['Convertor used to time unassigned paper', p.defaultConvertor], ['Sheeter used to time reels', p.defaultSheeter], ['Sheet GSM (median of Sheeting_Log)', p.gsm],
    ['PO required date when blank', `PO date + ${p.poLeadDays} days`], ['Overdue lots assumed to land in', `${p.overdueBufferDays} days`],
    ['Reels awaiting 2nd pass ready in', `${p.secondPassPendingDays} days`], ['Horizon', `${p.horizonWeeks} weeks`],
  ];
  const stages = STAGES.map((s) => [`Confidence — ${s.label}`, `${Math.round(s.conf * 100)}%`]);
  $('param-table').innerHTML = `<tbody>${[...rows, ...stages].map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</tbody>`;
}

// ---------- promise ----------
function runPromise() {
  const order = { sku: $('p-sku').value, qty: +$('p-qty').value, date: $('p-date').value };
  const r = promise(model, opts(), order);
  const out = $('promise-result');
  out.dataset.active = '1';
  if (!r) { out.innerHTML = ''; return; }
  const head = r.status === 'yes' ? `✓ Yes — ${n(r.qty)} ${esc(r.sku.name)} can be promised by ${d(r.date)}`
    : r.status === 'partial' ? `! Partly — ${n(r.byDate)} of ${n(r.qty)} by ${d(r.date)}`
      : `✕ Not by ${d(r.date)} — nothing uncommitted is ready by then`;
  const lines = [];
  if (r.status !== 'yes') lines.push(r.earliest ? `Full quantity available from the <b>week of ${d(r.earliest)}</b>.` : `The full quantity is not covered within the ${model.params.horizonWeeks}-week horizon under this scenario.`);
  if (r.coveredAt) {
    const st = STAGES.filter((s) => s.conf >= r.coveredAt.conf).pop();
    lines.push(`By the date it is covered counting stock up to <b>${esc(st.label.toLowerCase())}</b> (${Math.round(r.coveredAt.conf * 100)}% confidence)${r.coveredAt.pool ? ', <b>only if unassigned paper is made into this SKU</b>' : ''}.`);
  }
  if (r.committedBefore || r.forecastBefore) lines.push(`Already reserved ahead of it: ${n(r.committedBefore)} on open POs${state.includeForecast ? ` and ${n(r.forecastBefore)} for forecast` : ''}.`);
  if (state.usePool && r.poolByDate) lines.push(`Flexible pool could add up to ${n(r.poolByDate)} units by then (shared with other SKUs).`);
  if (r.status !== 'yes' && !(state.usePool && state.minConf <= 0.4)) {
    const wide = promise(model, { ...opts(), minConf: 0.4, usePool: true }, order);
    if (wide?.status === 'yes') lines.push(`Counting the full pipeline and assigning unassigned paper to this SKU, all of it could be ready by ${d(order.date)}.`);
    else if (wide?.earliest) lines.push(`Counting the full pipeline and assigning unassigned paper to this SKU, the full quantity could be ready from the <b>week of ${d(wide.earliest)}</b>.`);
  }
  if (r.sources.length) lines.push(`Supply landing by then: ${r.sources.map((s) => `${esc(s.stage.label)} ${n(s.units)}`).join(' · ')}.`);
  out.innerHTML = `<div class="verdict ${r.status}"><div class="head">${head}</div><ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul></div>`;
}

// ---------- wire up ----------
function init() {
  $('asof').textContent = `Data as of ${new Date(model.generatedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST · planning date ${d(model.today)}`;
  $('opt-conf').innerHTML = CONFIDENCE_LEVELS.map((l) => `<option value="${l.value}">${esc(l.label)}</option>`).join('');
  $('opt-conf').value = String(state.minConf);
  $('p-sku').innerHTML = model.skus.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} (${esc(s.code)})</option>`).join('');
  $('p-date').value = addDays(model.today, 7);
  $('opt-conf').addEventListener('change', (e) => { state.minConf = +e.target.value; render(); });
  $('opt-fc').addEventListener('change', (e) => { state.includeForecast = e.target.checked; render(); });
  $('opt-fc-upside').addEventListener('change', (e) => { state.upside = e.target.checked; render(); });
  $('opt-pool').addEventListener('change', (e) => { state.usePool = e.target.checked; render(); });
  $('promise-form').addEventListener('submit', (e) => { e.preventDefault(); runPromise(); });
  wireRefresh();
  wireFolds();
  renderParams();
  render();
  $('app').hidden = false;
}

load().then((m) => { model = m; init(); }).catch((e) => {
  document.body.innerHTML = `<p style="padding:24px">Could not load the dashboard: ${esc(e.message)}</p>`;
});
