import { computePlan, unitsPerKg, daysBetween } from './engine.js';
import { $, esc, n, c, d, STATUS, asOf, tipRows, load, wireRefresh, wireFolds, wireTips } from './shared.js';

let model;
const state = { includeForecast: true, upside: false };
const skuColor = (sku) => `var(--sku-${(model.skus.findIndex((s) => s.id === sku) % 5) + 1})`;
const skuName = (id) => model.skus.find((s) => s.id === id)?.name || '—';
const dot = (sku) => `<span class="dot" style="background:${skuColor(sku)}"></span>`;
const mt = (v) => (v == null ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const monthLabel = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const opts = () => ({ includeForecast: state.includeForecast, forecastConfidences: state.upside ? ['Committed', 'Likely', 'Upside'] : ['Committed', 'Likely'] });
const openBatches = () => model.plan.filter((b) => b.state !== 'handed');

function render() {
  const pv = computePlan(model, opts());
  renderBanner();
  renderKpis(pv);
  renderGap(pv);
  renderSuggest(pv);
  renderBatches();
  renderActual();
}

function renderBanner() {
  const el = $('plan-banner');
  el.hidden = model.planStatus === 'ok';
  el.className = `banner${model.planStatus === 'unreadable' ? ' warn' : ''}`;
  el.innerHTML = model.planStatus === 'unreadable'
    ? '<b>The Production Plan base is not connected yet.</b>The dashboard\'s Airtable token cannot read it. Add the "Production Plan" base to that token\'s access list in Airtable, then refresh. Until then this page shows what needs planning, with no planned batches counted.'
    : '<b>No batches in the Production Plan yet.</b>Add them with the "Add a Planned Batch" form in the Production Plan base. "What still needs planning" below shows where to start.';
}

function renderKpis(pv) {
  $('kpis').innerHTML = pv.rows.map((r) => {
    const mine = model.plan.filter((b) => b.sku === r.sku.id && b.counted).sort((a, b) => (a.ready < b.ready ? -1 : 1));
    const W = pv.weeks.length;
    const shortWithout = r.without.findIndex((v, w) => w < W && v < 0);
    const shortWith = r.withPlan.findIndex((v, w) => w < W && v < 0);
    const st = shortWith >= 0 ? 'short' : r.toPlanTotal > 0.5 ? 'low' : 'ok';
    const pre = r.plannedTotal > 0.5 ? 'With the plan, ' : '';
    const text = pre + (shortWith >= 0 ? `short from wk of ${d(pv.weeks[shortWith])}` : st === 'low' ? 'dips below safety stock' : `covered for ${W} weeks`);
    return `<article class="kpi">
      <div class="name">${dot(r.sku.id)}${esc(r.sku.name)} <span class="lbl">${esc(r.sku.code)}</span></div>
      <div class="big">${r.toPlanTotal > 0.5 ? n(r.toPlanTotal) : '0'}</div><div class="lbl">boxes still to plan for the next ${W} weeks${r.toPlanTotal > 0.5 && r.toPlanMt ? ` · about ${mt(r.toPlanMt)} MT of paper` : ''}</div>
      <div class="row"><span>Planned, not yet a real lot</span><b>${n(r.plannedTotal)}</b></div>
      <div class="row sub"><span>${mine.length ? `${mine.length} batch${mine.length > 1 ? 'es' : ''} · next ready ${d(mine[0].ready)}` : 'no open batch'}</span></div>
      <div class="row"><span>Without the plan, short from</span><b>${shortWithout >= 0 ? `wk of ${d(pv.weeks[shortWithout])}` : 'not short'}</b></div>
      <div class="row"><span class="pill ${st}">${STATUS[st].icon} ${esc(text[0].toUpperCase() + text.slice(1))}</span></div>
    </article>`;
  }).join('');
}

function renderGap(pv) {
  const { weeks, rows } = pv;
  const W = weeks.length;
  const head = `<thead><tr><th class="sku">Boxes left at week end</th>${weeks.map((w, i) => `<th>${i === 0 ? 'This wk' : 'Wk of'}<br>${d(w)}</th>`).join('')}<th>Later</th></tr></thead>`;
  const body = rows.map((r) => {
    const tipFor = (w) => `<b>${esc(r.sku.name)} · ${esc(w === W ? 'Beyond horizon' : `Week of ${d(weeks[w])}`)}</b>` + tipRows([
      ['Demand due', n(r.demand[w])], ['Pipeline landing', n(r.pipeline[w])], ['Planned batches landing', n(r.planned[w])],
      ['Left without the plan', n(r.without[w])], ['Left with the plan', n(r.withPlan[w])], ['Still to plan this week', n(r.toPlan[w])],
    ]);
    const line = (label, vals, sts) => `<tr><td class="sku">${label}</td>${vals.map((v, w) => `<td class="cell ${sts[w]}" data-tip="${esc(tipFor(w))}"><span>${STATUS[sts[w]].icon} ${c(v)}</span></td>`).join('')}</tr>`;
    return `<tbody><tr class="group"><td colspan="${W + 2}">${dot(r.sku.id)} ${esc(r.sku.name)} <span class="sub">· safety stock ${r.floor ? n(r.floor) : 'not set'}</span></td></tr>
      ${line('Without the plan', r.without, r.statusWithout)}
      ${line('With planned batches', r.withPlan, r.statusWith)}
      <tr><td class="sku">Still to plan</td>${r.toPlan.map((v, w) => `<td class="cell todo${v > 0.5 ? ' need' : ''}" data-tip="${esc(tipFor(w))}"><span>${v > 0.5 ? '+' + c(v) : '·'}</span></td>`).join('')}</tr></tbody>`;
  }).join('');
  $('gap-table').innerHTML = head + body;
  $('gap-legend').innerHTML = Object.entries(STATUS).map(([k, v]) => `<span class="pill ${k}">${v.icon} ${v.label}</span>`).join('')
    + `<span>Demand: <b>open POs${state.includeForecast ? ` + forecast${state.upside ? ' incl. upside' : ''}` : ' only'}</b> · pipeline: everything already assigned to a SKU, from finished boxes back to reels at the sheeter</span>`;
  const poolKg = model.pool.reduce((a, x) => a + x.kg, 0);
  const could = model.skus.map((s) => ({ s, boxes: model.pool.reduce((a, x) => a + x.kg * (unitsPerKg(model, s, x.size) || 0), 0) })).filter((x) => x.boxes > 0.5);
  $('gap-pool').textContent = poolKg > 0.5
    ? `Not counted above: ${n(poolKg)} kg of paper not yet assigned to a SKU.${could.length ? ` Made entirely into one SKU it could add up to ${could.map((x) => `${n(x.boxes)} ${x.s.name}`).join(', or ')}.` : ''} Assign it in Sheeting_Log to count it.`
    : '';
}

function renderSuggest(pv) {
  const rows = pv.rows.filter((r) => r.suggestions.length);
  $('suggest-hint').textContent = `Extra production needed on top of the pipeline and the planned batches, grouped by the month it is needed in. "Start coating by" is ${pv.leadDays} days before the first week it is needed, the usual time from coating to finished boxes.`;
  $('suggest-table').innerHTML = rows.length ? `<thead><tr><th>SKU</th><th>Needed in</th><th class="n">Boxes to plan</th><th class="n">Paper (MT)</th><th>First needed</th><th>Start coating by</th><th></th></tr></thead>${rows.map((r) => `<tbody>
      <tr class="group"><td colspan="2">${dot(r.sku.id)} ${esc(r.sku.name)}</td><td class="n">${n(r.toPlanTotal)}</td><td class="n">${mt(r.toPlanMt)}</td><td colspan="3"><span class="sub">${r.boxesPerMt ? `${n(r.boxesPerMt)} boxes per MT` : ''}</span></td></tr>
      ${r.suggestions.map((s) => `<tr><td></td><td>${esc(monthLabel(s.month))}</td><td class="n"><b>${n(s.boxes)}</b></td><td class="n">${mt(s.paperMt)}</td><td>week of ${d(s.neededBy)}</td><td>${d(s.startBy)}</td>
        <td>${s.late ? `<span class="pill short">✕ ${daysBetween(s.startBy, model.today)} days late: earliest boxes about ${d(s.earliestReady)}</span>` : `<span class="pill ok">✓ ${daysBetween(model.today, s.startBy)} days to go</span>`}</td></tr>`).join('')}</tbody>`).join('')}`
    : `<tr><td class="empty">Nothing more to plan: the pipeline and the planned batches cover demand for the next ${pv.weeks.length} weeks.</td></tr>`;
  const later = pv.rows.filter((r) => r.toPlanLater > 0.5);
  $('suggest-later').textContent = later.length ? `Beyond the ${pv.weeks.length}-week horizon, a further ${later.map((r) => `${n(r.toPlanLater)} ${r.sku.name}`).join(', ')} will be needed.` : '';
}

const route = (b) => [b.coater, b.sheeter, b.convertor].map((x) => esc(x || '?')).join(' <span class="route">→</span> ');

function renderBatches() {
  const rows = openBatches().sort((a, b) => ((a.ready || a.coatingDate || '9') < (b.ready || b.coatingDate || '9') ? -1 : 1));
  if (!rows.length) {
    $('batch-table').innerHTML = `<tr><td class="empty">${model.planStatus === 'unreadable' ? 'The Production Plan base could not be read.' : 'No open batches. Add one with the "Add a Planned Batch" form in the Production Plan base.'}</td></tr>`;
    return;
  }
  const flag = (b) => (b.state === 'incomplete' ? `<span class="pill low">! Not counted: ${esc(b.problem)}</span>`
    : b.slippedDays ? `<span class="pill short">✕ Coating date missed by ${b.slippedDays}d</span>`
      : b.problem ? `<span class="pill low">! ${esc(b.problem)}</span>` : '');
  const counted = rows.filter((b) => b.counted);
  $('batch-table').innerHTML = `<thead><tr><th>Batch</th><th>SKU</th><th class="n">Boxes</th><th class="n">Paper (MT)</th><th>Coating starts</th><th>FG ready</th><th>Status</th><th>Coater → sheeter → convertor</th><th>Covers</th></tr></thead>
    <tbody>${rows.map((b) => `<tr${b.notes ? ` data-tip="${esc(`<b>${esc(b.label)}</b><div>${esc(b.notes)}</div>`)}"` : ''}>
      <td>${esc(b.label)}</td><td>${b.sku ? `${dot(b.sku)} ${esc(skuName(b.sku))}` : '<span class="pill muted">none</span>'}</td>
      <td class="n">${b.boxes ? n(b.boxes) : '—'}</td><td class="n">${b.paperMt ? mt(b.paperMt) : '—'}</td><td>${d(b.coatingDate)}</td>
      <td>${d(b.ready || b.fgReady)}${b.ready && b.ready !== b.fgReady ? ` <span class="sub">(planned ${d(b.fgReady)})</span>` : ''}</td>
      <td>${esc(b.status)} ${flag(b)}</td><td>${route(b)}</td><td>${esc(b.demandCovered || '—')}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="2"><b>Counted as planned supply</b></td><td class="n"><b>${n(counted.reduce((a, b) => a + b.boxes, 0))}</b></td><td class="n"><b>${mt(counted.reduce((a, b) => a + b.paperMt, 0))}</b></td><td colspan="5"></td></tr></tfoot>`;
}

function renderActual() {
  const rows = model.plan.filter((b) => b.state === 'handed').sort((a, b) => ((b.coatingDate || '') < (a.coatingDate || '') ? -1 : 1));
  if (!rows.length) {
    $('actual-table').innerHTML = '<tr><td class="empty">No batch has been handed over yet. Enter a batch\'s MTN number in the Production Plan once its reels leave the coater, and it shows up here.</td></tr>';
    return;
  }
  const late = (planned, actual) => {
    if (!planned || !actual) return '';
    const days = daysBetween(planned, actual);
    return days > 0 ? ` <span class="pill short">✕ ${days}d late</span>` : days < 0 ? ` <span class="pill ok">✓ ${-days}d early</span>` : ' <span class="pill ok">✓ on time</span>';
  };
  const arrow = ' <span class="route">→</span> ';
  $('actual-table').innerHTML = `<thead><tr><th>Batch</th><th>SKU</th><th>MTN</th><th>Where it is now</th><th class="n">Boxes planned</th><th class="n">Made so far</th><th class="n">Still to come</th><th class="n">Expected vs plan</th>
      <th>Paper, MT: plan → on MTN</th><th>Coating planned → MTN date</th><th>FG ready: plan → actual</th></tr></thead><tbody>${rows.map((b) => {
    const a = b.actual;
    const lead = `<td>${esc(b.label)}</td><td>${b.sku ? `${dot(b.sku)} ${esc(skuName(b.sku))}` : '—'}</td>`;
    if (!a) return `<tr>${lead}<td>${esc(b.mtn || '—')}</td><td><span class="pill short">✕ ${esc(b.problem || 'Not traced')}</span></td><td class="n">${n(b.boxes)}</td><td colspan="3"></td><td>${mt(b.paperMt)}</td><td>${d(b.coatingDate)}</td><td>${d(b.fgReady)}</td></tr>`;
    const known = a.lots > 0 && (a.stage === 'In conversion' || a.finished); // all of its paper is with convertors
    const pct = known && b.boxes ? (a.boxesMade + a.boxesToCome) / b.boxes : null;
    return `<tr>${lead}<td>${a.mtnNumbers.map(esc).join(', ')}</td><td>${a.finished ? '<span class="pill ok">✓ Converted</span>' : esc(a.stage)}</td>
      <td class="n">${n(b.boxes)}</td><td class="n"><b>${n(a.boxesMade)}</b></td><td class="n">${n(a.boxesToCome)}</td>
      <td class="n">${pct == null ? '<span class="sub">in progress</span>' : `<span class="pill ${pct < 0.9 ? 'low' : 'ok'}">${pct < 0.9 ? '!' : '✓'} ${Math.round(pct * 100)}%</span>`}</td>
      <td>${mt(b.paperMt)}${arrow}${mt(a.paperKg / 1000)}</td><td>${d(b.coatingDate)}${arrow}${d(a.mtnDate)}</td>
      <td>${d(b.fgReady)}${arrow}${a.fgDate ? `${a.finished ? '' : 'exp. '}${d(a.fgDate)}${late(b.fgReady, a.fgDate)}` : '—'}</td></tr>`;
  }).join('')}</tbody>`;
}

function renderHow() {
  const p = model.params;
  $('how-list').innerHTML = [
    'A batch counts as planned supply while its Status is Planned, Confirmed or Started and it has no MTN number. Cancelled batches are ignored.',
    'Once its MTN number is entered, the batch stops counting as plan. The real lot is counted instead, as it moves through MTN_Log, Sheeting_Log and Conversion_Log, and the batch moves to "Plan vs actual".',
    'Boxes come from "Boxes Counted" in the Production Plan: the boxes typed in, or the paper in MT turned into boxes with the SKU\'s boxes per MT.',
    `The FG date is the Planned FG Ready Date, or the coating date plus ${p.planLeadDays} days when none is entered.`,
    'A batch whose coating date has passed while it is still Planned or Confirmed is assumed to start today, and its FG date moves out by the same number of days.',
    'On the Serviceability page, planned batches are counted only in the "Full pipeline" view, at 40% confidence.',
    `"Still to plan" is the extra production needed so that each SKU never drops below its safety stock (zero where none is set) over the next ${p.horizonWeeks} weeks. Paper not yet assigned to a SKU is left out.`,
    model.planSource === 'plan'
      ? 'Planned supply now comes from the Production Plan base. The older Forward Projection coating plan is no longer counted, so nothing is counted twice.'
      : 'While the Production Plan has no batches, the older Forward Projection coating plan still feeds the "Full pipeline" view on the Serviceability page. It stops being counted as soon as the first batch is entered here.',
  ].map((t) => `<li>${esc(t)}</li>`).join('');
}

function init() {
  $('asof').textContent = asOf(model);
  $('opt-fc').addEventListener('change', (e) => { state.includeForecast = e.target.checked; $('opt-fc-upside').disabled = !e.target.checked; render(); });
  $('opt-fc-upside').addEventListener('change', (e) => { state.upside = e.target.checked; render(); });
  wireRefresh(() => model.generatedAt);
  wireFolds();
  wireTips();
  renderHow();
  render();
  $('app').hidden = false;
}

load().then((m) => { model = m; init(); }).catch((e) => {
  document.body.innerHTML = `<p style="padding:24px">Could not load the dashboard: ${esc(e.message)}</p>`;
});
