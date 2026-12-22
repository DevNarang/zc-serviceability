import { computePlan, unitsPerKg, daysBetween, addDays, mondayOf } from './engine.js';
import { $, esc, n, c, d, STATUS, asOf, tipRows, load, wireRefresh, wireFolds, wireTips } from './shared.js';

let model;
const state = { includeForecast: true, upside: false };
const skuColor = (sku) => `var(--sku-${(Math.max(0, model.skus.findIndex((s) => s.id === sku)) % 5) + 1})`;
const skuName = (id) => model.skus.find((s) => s.id === id)?.name || '—';
const dot = (sku) => `<span class="dot" style="background:${skuColor(sku)}"></span>`;
const mt = (v) => (v == null ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const kg = (v) => (v == null ? '—' : Math.abs(v) < 1000 ? (Math.round(v * 10) / 10).toLocaleString('en-IN') : n(v));
const one = (v) => (v == null ? '—' : v.toFixed(1));
const monthLabel = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const opts = () => ({ includeForecast: state.includeForecast, forecastConfidences: state.upside ? ['Committed', 'Likely', 'Upside'] : ['Committed', 'Likely'] });
const pill = (cls, text) => `<span class="pill ${cls}">${cls === 'ok' ? '✓' : cls === 'short' ? '✕' : cls === 'low' ? '!' : ''} ${esc(text)}</span>`;
const days = (k) => `${k} day${k === 1 ? '' : 's'}`;
const arrow = ' <span class="route">→</span> ';
const openRuns = () => model.plan.runs.filter((r) => r.state !== 'handed').sort((a, b) => ((a.inDate || '9') < (b.inDate || '9') ? -1 : 1));
// How long until a date, as a pill: red once it has passed, amber inside a week.
const due = (iso, verb) => {
  const k = daysBetween(model.today, iso);
  return k < 0 ? pill('short', `${verb} date passed ${days(-k)} ago`) : k <= 7 ? pill('low', `${verb} ${k === 0 ? 'today' : `in ${days(k)}`}`) : pill('ok', `${verb} in ${days(k)}`);
};

function render() {
  const pv = computePlan(model, opts());
  renderBanner();
  renderGlance();
  renderKpis(pv);
  renderGap(pv);
  renderSuggest(pv);
  renderSchedule();
  renderMaterials();
  renderRuns();
  renderYield();
  renderActual();
}

function renderBanner() {
  const el = $('plan-banner');
  el.hidden = model.planStatus === 'ok';
  el.className = `banner${model.planStatus === 'unreadable' ? ' warn' : ''}`;
  el.innerHTML = model.planStatus === 'unreadable'
    ? '<b>The Production Plan base is not connected yet.</b>The dashboard\'s Airtable token cannot read it. Add the "Production Plan" base to that token\'s access list in Airtable, then refresh. Until then this page shows what needs planning, with no coating runs, materials or planned boxes.'
    : '<b>No coating runs in the Production Plan yet.</b>Add a run in the Coating Plan table of the Production Plan base, then its sheeting and conversion plans. "What still needs planning" below shows where to start.';
}

// ---------- at a glance ----------
function renderGlance() {
  const P = model.plan;
  const el = $('glance');
  el.hidden = model.planStatus !== 'ok';
  if (el.hidden) return;
  const tile = (name, big, lbl, rows) => `<article class="kpi"><div class="name">${esc(name)}</div><div class="big">${big}</div><div class="lbl">${esc(lbl)}</div>${rows.map(([k, v]) => `<div class="row"><span>${esc(k)}</span><b>${v}</b></div>`).join('')}</article>`;
  const buy = (kind) => P.needs.filter((x) => x.kind === kind && x.buy > 0);
  const first = (rows) => rows.map((x) => x.orderBy).sort()[0];
  const reserve = (kind) => P.needs.filter((x) => x.kind === kind).reduce((a, x) => a + x.canReserve, 0);
  const buyTile = (kind, name, noun) => {
    const rows = buy(kind);
    const total = rows.reduce((a, x) => a + x.buy, 0);
    return tile(name, total > 0 ? `${kg(total)} kg` : 'Nothing', total > 0 ? `${noun} still to order for the runs planned` : `to order: the runs planned are covered${reserve(kind) > 0.5 ? ' once free stock is reserved' : ''}`, [
      ['Order by', rows.length ? `${d(first(rows))} ${due(first(rows), 'Order')}` : '—'],
      ['Free stock still to reserve', reserve(kind) > 0.5 ? `${kg(reserve(kind))} kg` : 'none'],
    ]);
  };
  const open = openRuns().filter((r) => r.state === 'open');
  const next = open.filter((r) => !r.started)[0];
  const risky = open.filter((r) => r.slipDays > 0 || r.issues.length || r.problem);
  const counted = P.conversions.filter((x) => x.counted);
  const boxes = counted.reduce((a, x) => a + x.boxes, 0);
  const atPast = counted.every((x) => x.boxesAtPast != null) && counted.length ? counted.reduce((a, x) => a + x.boxesAtPast, 0) : null;
  const fg = counted.map((x) => x.ready).sort();
  el.innerHTML = [
    buyTile('paper', 'Base paper to order', 'of base paper'),
    buyTile('rm', 'RM to order', 'of raw material'),
    tile('Coating runs planned', n(open.length), `${kg(open.reduce((a, r) => a + r.baseKg, 0))} kg of base paper in, ${kg(open.reduce((a, r) => a + r.coatedKg, 0))} kg coated out`, [
      ['Next run starts', next ? `${esc(next.label)} · ${d(next.start)}${next.slipDays ? ` <span class="sub">(planned ${d(next.inDate)})</span>` : ''}` : '—'],
      ['Runs at risk', risky.length ? pill('short', `${risky.length} of ${open.length}`) : pill('ok', 'none')],
    ]),
    tile('Boxes planned', n(boxes), 'from conversion plans, not yet a real lot', [
      ['FG ready', fg.length ? (fg[0] === fg[fg.length - 1] ? d(fg[0]) : `${d(fg[0])} to ${d(fg[fg.length - 1])}`) : '—'],
      ['If past yield holds', atPast == null ? '—' : `${n(atPast)} <span class="sub">(${Math.round((atPast / boxes) * 100)}%)</span>`],
    ]),
  ].join('');
}

function renderKpis(pv) {
  $('kpis').innerHTML = pv.rows.map((r) => {
    const mine = model.plan.conversions.filter((b) => b.sku === r.sku.id && b.counted).sort((a, b) => (a.ready < b.ready ? -1 : 1));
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
      <div class="row sub"><span>${mine.length ? `${mine.length} conversion plan${mine.length > 1 ? 's' : ''} · next ready ${d(mine[0].ready)}` : 'no conversion plan'}</span></div>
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
      ['Demand due', n(r.demand[w])], ['Pipeline landing', n(r.pipeline[w])], ['Planned boxes landing', n(r.planned[w])],
      ['Left without the plan', n(r.without[w])], ['Left with the plan', n(r.withPlan[w])], ['Still to plan this week', n(r.toPlan[w])],
    ]);
    const line = (label, vals, sts) => `<tr><td class="sku">${label}</td>${vals.map((v, w) => `<td class="cell ${sts[w]}" data-tip="${esc(tipFor(w))}"><span>${STATUS[sts[w]].icon} ${c(v)}</span></td>`).join('')}</tr>`;
    return `<tbody><tr class="group"><td colspan="${W + 2}">${dot(r.sku.id)} ${esc(r.sku.name)} <span class="sub">· safety stock ${r.floor ? n(r.floor) : 'not set'}</span></td></tr>
      ${line('Without the plan', r.without, r.statusWithout)}
      ${line('With the plan', r.withPlan, r.statusWith)}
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
  $('suggest-hint').textContent = `Extra production needed on top of the pipeline and the plan, grouped by the month it is needed in. "Start coating by" is ${pv.leadDays} days before the first week it is needed, the usual time from coating to finished boxes. "Order paper by" is another ${pv.paperLeadDays} days earlier, the time paper takes to arrive.`;
  $('suggest-table').innerHTML = rows.length ? `<thead><tr><th>SKU</th><th>Needed in</th><th class="n">Boxes to plan</th><th class="n">Paper (MT)</th><th>First needed</th><th>Order paper by</th><th>Start coating by</th><th></th></tr></thead>${rows.map((r) => `<tbody>
      <tr class="group"><td colspan="2">${dot(r.sku.id)} ${esc(r.sku.name)}</td><td class="n">${n(r.toPlanTotal)}</td><td class="n">${mt(r.toPlanMt)}</td><td colspan="4"><span class="sub">${r.boxesPerMt ? `${n(r.boxesPerMt)} boxes per MT` : ''}</span></td></tr>
      ${r.suggestions.map((s) => `<tr><td></td><td>${esc(monthLabel(s.month))}</td><td class="n"><b>${n(s.boxes)}</b></td><td class="n">${mt(s.paperMt)}</td><td>week of ${d(s.neededBy)}</td>
        <td>${d(s.orderPaperBy)}${s.paperLate ? ' <span class="sub">(passed)</span>' : ''}</td><td>${d(s.startBy)}</td>
        <td>${s.late ? pill('short', `${days(daysBetween(s.startBy, model.today))} late: earliest boxes about ${d(s.earliestReady)}`) : s.paperLate ? pill('low', 'Needs paper already on hand or on order') : pill('ok', `${days(daysBetween(model.today, s.orderPaperBy))} to order paper`)}</td></tr>`).join('')}</tbody>`).join('')}`
    : `<tr><td class="empty">Nothing more to plan: the pipeline and the plan cover demand for the next ${pv.weeks.length} weeks.</td></tr>`;
  const later = pv.rows.filter((r) => r.toPlanLater > 0.5);
  $('suggest-later').textContent = later.length ? `Beyond the ${pv.weeks.length}-week horizon, a further ${later.map((r) => `${n(r.toPlanLater)} ${r.sku.name}`).join(', ')} will be needed.` : '';
}

// ---------- schedule ----------
// One block per coating run: coating, then each sheeting plan, then each conversion plan,
// on a shared calendar. Solid bars are where the work is now expected; a dashed outline is
// the planned date when a late start or late material has moved it.
function renderSchedule() {
  const P = model.plan;
  const runs = openRuns().filter((r) => r.inDate);
  const el = $('schedule');
  if (!runs.length) { el.innerHTML = `<p class="empty">${model.planStatus === 'unreadable' ? 'The Production Plan base could not be read.' : 'No open coating run to show. Add one in the Coating Plan table.'}</p>`; $('schedule-legend').innerHTML = ''; return; }
  const sps = (r) => P.sheeting.filter((s) => s.run === r.id);
  const cvs = (s) => P.conversions.filter((x) => x.sheeting === s.id);
  const all = [model.today];
  for (const r of runs) {
    all.push(r.inDate, r.outDate, r.start, ...[...r.paperFrom, ...r.rmFrom].map((x) => x.arrives));
    for (const s of sps(r)) { all.push(s.inDate, s.outDate); for (const x of cvs(s)) all.push(x.sheetsIn, x.fgReady, x.ready); }
  }
  const dates = all.filter(Boolean).sort();
  const start = mondayOf(dates[0]);
  const total = daysBetween(start, addDays(dates[dates.length - 1], 21)) + 1;
  const pos = (iso) => (daysBetween(start, iso) / total) * 100;
  const span = (from, to) => `left:${pos(from).toFixed(2)}%;width:${(((daysBetween(from, to || from) + 1) / total) * 100).toFixed(2)}%`;
  const bars = (from, to, slip, cls, color, tip, text) => {
    if (!from) return `<span class="g-txt" style="left:0">${pill('low', 'No dates yet')} ${text}</span>`;
    const end = to && to >= from ? to : from;
    const f2 = addDays(from, slip), e2 = addDays(end, slip);
    return `${slip ? `<span class="g-bar ghost" style="${span(from, end)}"></span>` : ''}<span class="g-bar ${cls}" style="${span(f2, e2)}${color ? `;background:${color}` : ''}" data-tip="${esc(tip)}"></span><span class="g-txt" style="left:${(pos(e2) + 100 / total).toFixed(2)}%">${text}</span>`;
  };
  const row = (label, inner) => `<div class="g-row"><div class="g-label">${label}</div><div class="g-track">${inner}<i class="g-today" style="left:${pos(model.today).toFixed(2)}%"></i></div></div>`;
  const ticks = [];
  for (let t = start; daysBetween(start, t) < total; t = addDays(t, 7)) ticks.push(`<span class="g-tick" style="left:${pos(t).toFixed(2)}%">${d(t)}</span>`);
  const body = runs.map((r) => {
    const mats = [...r.paperFrom.map((x) => ({ ...x, kind: 'Paper lot' })), ...r.rmFrom.map((x) => ({ ...x, kind: x.material || 'RM batch' }))].filter((x) => x.arrives);
    const marks = mats.map((x) => `<i class="g-mark${x.arrives > r.inDate ? ' late' : ''}" style="left:${(pos(x.arrives) + 50 / total).toFixed(2)}%" data-tip="${esc(`<b>${esc(x.name)}</b>` + tipRows([[x.kind, `${kg(x.kg)} kg`], ['Arrives', d(x.arrives)], ['Status', x.status]]))}">▼</i>`).join('');
    const flag = r.state === 'incomplete' ? pill('low', 'No In Date or base paper: not counted')
      : r.slipDays ? pill('short', `Starts ${days(r.slipDays)} late: ${d(r.start)}`)
        : r.problem ? pill('low', r.problem) : r.issues.length ? pill('low', `${r.issues.length} thing${r.issues.length > 1 ? 's' : ''} to check`) : pill('ok', 'On plan');
    const coatTip = `<b>${esc(r.label)} coating at ${esc(r.coater || '?')}</b>` + tipRows([['In', d(r.inDate)], ['Out', d(r.outDate)], ['Base paper in', `${kg(r.baseKg)} kg`], ['Coated paper out', `${kg(r.coatedKg)} kg`], ['Status', r.status]]);
    const head = `<div class="g-group"><span><b>${esc(r.label)}</b> · ${esc(r.coater || 'no coater')} · ${esc(r.paperType || 'paper type not set')} ${esc(r.deckle || '?')} mm · ${esc(r.treatment || 'no treatment')} ${flag}</span></div>`;
    const coat = row('Coating', marks + bars(r.inDate, r.outDate, r.slipDays, 'coat', null, coatTip, `${kg(r.baseKg)} kg base ${arrow} ${kg(r.coatedKg)} kg coated`));
    const rest = sps(r).map((s) => {
      const tip = `<b>${esc(s.label)} sheeting at ${esc(s.sheeter || '?')}</b>` + tipRows([['In', d(s.inDate)], ['Out', d(s.outDate)], ['Sheet size', s.size || '—'], ['Sheets', n(s.sheets)], ['Coated paper taken', `${kg(s.coatedKg)} kg`]]);
      return row(`Sheeting ${esc(s.label)}`, bars(s.inDate, s.outDate, r.slipDays, 'sheet', null, tip, `${esc(s.size || 'no size')} · ${n(s.sheets)} sheets at ${esc(s.sheeter || '?')}`))
        + cvs(s).map((x) => {
          const cTip = `<b>${esc(x.label)} at ${esc(x.convertor || '?')}</b>` + tipRows([['SKU', x.sku ? skuName(x.sku) : x.skuCode || '—'], ['Sheets in', d(x.sheetsIn)], ['FG ready', d(x.ready || x.fgReady)], ['Sheets', n(x.sheets)], ['Boxes', n(x.boxes)], ['Ups per kg', one(x.upsPerKg)]]);
          const name = x.sku ? `${dot(x.sku)} ${esc(skuName(x.sku))}` : esc(x.skuCode || 'No SKU');
          return row(`${name} <span class="sub">${esc(x.label)}</span>`, bars(x.sheetsIn || x.fgReady, x.fgReady, r.slipDays, 'conv', x.sku ? skuColor(x.sku) : null, cTip,
            `${n(x.boxes)} boxes at ${esc(x.convertor || '?')} · FG ${d(x.ready || x.fgReady)}${x.problem ? ` ${pill('low', x.problem)}` : ''}`));
        }).join('');
    }).join('');
    return head + coat + (rest || row('', '<span class="g-txt" style="left:0">No sheeting plan yet</span>'));
  }).join('');
  el.innerHTML = `<div class="gantt" style="--days:${total};--w:${Math.max(640, total * 15)}px"><div class="g-row g-axis"><div class="g-label"></div><div class="g-track">${ticks.join('')}<i class="g-today" style="left:${pos(model.today).toFixed(2)}%"></i></div></div>${body}</div>`;
  $('schedule-legend').innerHTML = `<span><i class="sw" style="background:var(--ink)"></i>Coating</span><span><i class="sw" style="background:var(--ink-2)"></i>Sheeting</span>`
    + model.skus.map((s) => `<span><i class="sw" style="background:${skuColor(s.id)}"></i>Conversion: ${esc(s.name)}</span>`).join('')
    + '<span><i class="sw ghost"></i>Planned date, when it has moved</span><span>▼ reserved paper or RM arrives</span><span><i class="sw today"></i>Today</span>';
}

// ---------- materials ----------
function renderMaterials() {
  const P = model.plan;
  const lead = model.params;
  $('needs-hint').textContent = `For each coating run that has not started: what is still not reserved, whether free stock that fits can cover it, and what is left to buy. "Order by" is the run's In Date less ${lead.paperLeadDays} days for paper and ${lead.rmLeadDays} days for RM${lead.paperLeadFromLog || lead.rmLeadFromLog ? ' (taken from past orders in the log where it has at least three)' : ' (assumed until the log has three orders with both an order and an arrival date)'}.`;
  $('needs-table').innerHTML = P.needs.length ? `<thead><tr><th>Material</th><th>For</th><th>Needed by</th><th class="n">Needs, kg</th><th class="n">Reserved</th><th class="n">Still short</th><th>Free stock that fits</th><th class="n">To buy, kg</th><th>Order by</th><th></th></tr></thead>
    <tbody>${P.needs.map((x) => `<tr><td>${esc(x.material)}</td><td>${esc(x.run)} <span class="sub">${esc(x.coater || '')}</span></td><td>${d(x.neededBy)}</td><td class="n">${kg(x.need)}</td><td class="n">${kg(x.reserved)}</td><td class="n"><b>${kg(x.short)}</b></td>
      <td>${x.from.length ? x.from.map((f) => `${kg(f.kg)} kg in ${esc(f.name)}${f.arrives > x.neededBy ? ` <span class="pill short">✕ arrives ${d(f.arrives)}</span>` : ''}`).join(', ') : '<span class="sub">none</span>'}</td>
      <td class="n">${x.buy ? `<b>${kg(x.buy)}</b>` : '0'}</td><td>${x.orderBy ? d(x.orderBy) : '—'}</td>
      <td>${x.buy ? due(x.orderBy, 'Order') : pill('low', 'Reserve the free stock')}</td></tr>`).join('')}</tbody>`
    : `<tr><td class="empty">${model.planStatus === 'ok' ? 'Every coating run that has not started has its paper and RM reserved.' : 'No coating runs to check.'}</td></tr>`;

  const stockFlag = (s) => {
    if (s.dead) return pill('muted', 'Cancelled');
    if (s.usedUp) return pill('muted', 'Used up');
    const nextUse = s.uses.filter((u) => !u.done && u.date).sort((a, b) => (a.date < b.date ? -1 : 1))[0];
    if (s.overdue) return pill('short', `Expected ${d(s.expected)}, not received`);
    if (!s.arrives) return pill('low', 'No expected date');
    if (nextUse && s.arrives > nextUse.date) return pill('short', `Arrives ${days(daysBetween(nextUse.date, s.arrives))} after ${nextUse.run} starts`);
    if (s.reserved > s.kg + 0.5) return pill('short', `Over-reserved by ${kg(s.reserved - s.kg)} kg`);
    if (nextUse && !s.onHand) return pill('ok', `${days(daysBetween(s.arrives, nextUse.date))} before ${nextUse.run}`);
    return s.onHand ? pill('ok', 'In stock') : '';
  };
  const usesOf = (s) => (s.uses.length ? s.uses.map((u) => `${esc(u.run)} · ${d(u.date)} · ${kg(u.kg)} kg${u.done ? ' <span class="sub">(coated)</span>' : ''}`).join('<br>') : '<span class="sub">not reserved</span>');
  const stockTable = (rows, cols, what) => (rows.length ? `<thead><tr>${cols.map((x) => `<th${x[2] ? ' class="n"' : ''}>${x[0]}</th>`).join('')}<th>Status</th><th>${what === 'paper' ? 'Arrives' : 'Arrives'}</th><th>Reserved for</th><th class="n">Free, kg</th><th></th></tr></thead>
    <tbody>${rows.map((s) => `<tr>${cols.map((x) => `<td${x[2] ? ' class="n"' : ''}>${x[1](s)}</td>`).join('')}<td>${esc(s.status)}</td><td>${s.onHand ? `<span class="sub">received</span> ${s.received ? d(s.received) : ''}` : d(s.expected)}</td><td>${usesOf(s)}</td><td class="n">${s.dead ? '—' : `<b>${kg(s.free)}</b>`}</td><td>${stockFlag(s)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="${cols.length - 1}"><b>Total, not cancelled</b></td><td class="n"><b>${kg(rows.filter((s) => !s.dead).reduce((a, s) => a + s.kg, 0))}</b></td><td colspan="3"></td><td class="n"><b>${kg(rows.reduce((a, s) => a + s.free, 0))}</b></td><td></td></tr></tfoot>`
    : `<tr><td class="empty">Nothing logged yet.</td></tr>`);
  const byArrival = (a, b) => String(a.arrives || '9').localeCompare(String(b.arrives || '9'));
  $('paper-table').innerHTML = stockTable([...P.paperLots].sort(byArrival), [
    ['Paper lot', (s) => esc(s.name)], ['Paper', (s) => `${esc(s.type || '—')} · ${esc(s.deckle || '?')} mm`], ['Delivered to', (s) => esc(s.at || '—')], ['Quantity, kg', (s) => kg(s.kg), 1],
  ], 'paper');
  $('rm-table').innerHTML = stockTable([...P.rmBatches].sort(byArrival), [
    ['RM batch', (s) => esc(s.name)], ['Material', (s) => esc(s.materialName || '—')], ['Held at', (s) => esc(s.at || '—')], ['Quantity, kg', (s) => kg(s.kg), 1],
  ], 'rm');

  $('ledger-table').innerHTML = P.ledger.length ? `<thead><tr><th>Date</th><th>What happens</th><th class="n">Arrives, kg</th><th class="n">Used, kg</th><th class="n">Balance after, kg</th></tr></thead>${P.ledger.map((g) => `<tbody>
      <tr class="group"><td colspan="4">${esc(g.name)} ${g.short ? pill('short', `Runs out on ${d(g.short.date)}: ${kg(g.short.kg)} kg short`) : pill('ok', `${kg(g.end)} kg left after the plan`)}</td><td class="n">${kg(g.end)}</td></tr>
      ${g.events.map((e) => `<tr><td>${e.date ? d(e.date) : '<span class="pill low">! no date</span>'}</td><td>${esc(e.text)} <span class="sub">${esc(e.note || '')}</span></td><td class="n">${e.in ? `+${kg(e.in)}` : ''}</td><td class="n">${e.out ? `−${kg(e.out)}` : ''}</td>
        <td class="n">${e.balance == null ? '—' : e.balance < -0.5 ? `<span class="pill short">✕ ${kg(e.balance)}</span>` : kg(e.balance)}</td></tr>`).join('')}</tbody>`).join('')}`
    : '<tr><td class="empty">No paper lots, RM batches or coating runs yet.</td></tr>';
}

// ---------- coating runs ----------
function renderRuns() {
  const runs = openRuns();
  if (!runs.length) { $('runs-table').innerHTML = `<tr><td class="empty">${model.planStatus === 'unreadable' ? 'The Production Plan base could not be read.' : 'No open coating run.'}</td></tr>`; return; }
  const cover = (have, need, unit = '') => (need <= 0.05 ? '<span class="sub">none needed</span>' : have + 0.5 >= need ? pill('ok', `${kg(have)} of ${kg(need)}${unit}`) : pill('low', `${kg(have)} of ${kg(need)}${unit}`));
  $('runs-table').innerHTML = `<thead><tr><th>Run</th><th>Coater</th><th>In → Out</th><th>Paper</th><th>Treatment</th><th class="n">Base paper in, kg</th><th class="n">Alginate, kg</th><th class="n">Glycerol, kg</th><th class="n">Pass II RM, kg</th><th class="n">Coated out, kg</th><th>Paper reserved</th><th>RM reserved</th><th>Sheeting</th><th>Status</th></tr></thead>
    <tbody>${runs.map((r) => {
    const rmShort = r.rm.filter((m) => m.need > 0.05 && m.reserved + 0.5 < m.need);
    const rmNeeded = r.rm.some((m) => m.need > 0.05);
    const tip = r.issues.length ? ` data-tip="${esc(`<b>${esc(r.label)}: to check</b>${r.issues.map((x) => `<div>${esc(x)}</div>`).join('')}`)}"` : '';
    const flags = [
      r.state === 'incomplete' ? pill('low', 'Not counted: no In Date or base paper') : '',
      r.slipDays ? pill('short', `Starts ${d(r.start)}, ${days(r.slipDays)} late`) : '',
      r.problem ? pill('low', r.problem) : '',
      r.issues.length ? pill('low', `${r.issues.length} to check`) : '',
    ].join(' ');
    return `<tr${tip}><td><b>${esc(r.label)}</b></td><td>${esc(r.coater || '—')}</td><td>${d(r.inDate)}${arrow}${d(r.outDate)}</td><td>${esc(r.paperType || '—')} · ${esc(r.deckle || '?')} mm</td><td>${esc(r.treatment || '—')}</td>
      <td class="n">${kg(r.baseKg)}</td>${r.rm.map((m) => `<td class="n">${m.need > 0.05 ? kg(m.need) : '—'}</td>`).join('')}<td class="n"><b>${kg(r.coatedKg)}</b></td>
      <td>${cover(r.paperReserved, r.baseKg, ' kg')}</td>
      <td>${!rmNeeded ? '<span class="sub">none needed</span>' : rmShort.length ? rmShort.map((m) => pill('low', `${m.name.replace(/^Pass I RM \(\d\) - /, '')} short ${kg(m.need - m.reserved)} kg`)).join(' ') : pill('ok', 'All three')}</td>
      <td>${kg(r.sheetingKg)} kg planned${r.unplannedKg > 1 ? ` <span class="sub">· ${kg(r.unplannedKg)} kg not planned</span>` : ''}</td>
      <td>${esc(r.status)} ${flags}</td></tr>`;
  }).join('')}</tbody>
    <tfoot><tr><td colspan="5"><b>Total</b></td><td class="n"><b>${kg(runs.reduce((a, r) => a + r.baseKg, 0))}</b></td>${[0, 1, 2].map((i) => `<td class="n"><b>${kg(runs.reduce((a, r) => a + r.rm[i].need, 0))}</b></td>`).join('')}<td class="n"><b>${kg(runs.reduce((a, r) => a + r.coatedKg, 0))}</b></td><td colspan="4"></td></tr></tfoot>`;
}

// ---------- expected yield ----------
function renderYield() {
  const P = model.plan;
  const runs = openRuns();
  const rows = P.conversions.filter((x) => runs.some((r) => r.id === x.run));
  if (!rows.length) { $('yield-table').innerHTML = `<tr><td class="empty">${model.planStatus === 'unreadable' ? 'The Production Plan base could not be read.' : 'No conversion plan yet. Add one in the Conversion Plan table, picking a sheeting plan and a route.'}</td></tr>`; }
  else {
    const past = (x) => {
      if (x.pastPerKg == null) return '<span class="sub">no past lot</span>';
      const gap = x.perCoatedKg / x.pastPerKg - 1;
      return `${one(x.pastPerKg)} <span class="sub">(${x.pastLots} lot${x.pastLots > 1 ? 's' : ''})</span>${gap > 0.03 ? ` ${pill('low', `plan is ${Math.round(gap * 100)}% higher`)}` : ''}`;
    };
    $('yield-table').innerHTML = `<thead><tr><th>Lot</th><th>SKU</th><th>Convertor</th><th>Sheet size</th><th class="n">Sheets</th><th class="n">Ups per sheet</th><th class="n">Sheet weight, g</th><th class="n">Ups per kg</th><th class="n">Boxes expected</th><th class="n">Per kg of base paper</th><th>Past lots, per kg</th><th class="n">Boxes if past yield holds</th><th>Sheets in → FG ready</th><th>Covers</th></tr></thead>
      ${runs.map((r) => {
      const mine = rows.filter((x) => x.run === r.id);
      const loose = P.sheeting.filter((s) => s.run === r.id && s.unallocated > 0.5);
      if (!mine.length && !loose.length && !(r.unplannedKg > 1)) return '';
      const sheets = P.sheeting.filter((s) => s.run === r.id).reduce((a, s) => a + s.sheets, 0);
      return `<tbody><tr class="group"><td colspan="14">${esc(r.label)} <span class="sub">· ${kg(r.baseKg)} kg base paper ${arrow} ${kg(r.coatedKg)} kg coated ${arrow} ${n(sheets)} sheets ${arrow} ${n(r.boxes)} boxes · ${r.baseKg > 0 ? one(r.boxes / r.baseKg) : '—'} boxes per kg of all the base paper in the run</span></td></tr>
        ${mine.map((x) => `<tr><td>${esc(x.label)} <span class="sub">${esc(x.sheetingLabel)}</span></td><td>${x.sku ? `${dot(x.sku)} ${esc(skuName(x.sku))}` : esc(x.skuCode || '—')}</td><td>${esc(x.convertor || '—')}</td><td>${esc(x.size || '—')}</td>
          <td class="n">${n(x.sheets)}</td><td class="n">${x.ups ?? '—'}</td><td class="n">${one(x.sheetG)}</td><td class="n"><b>${one(x.upsPerKg)}</b></td><td class="n"><b>${n(x.boxes)}</b></td><td class="n">${one(x.perBaseKg)}</td>
          <td>${past(x)}</td><td class="n">${x.boxesAtPast == null ? '—' : n(x.boxesAtPast)}</td>
          <td>${d(x.sheetsIn)}${arrow}${d(x.ready || x.fgReady)}${x.ready && x.fgReady && x.ready !== x.fgReady ? ` <span class="sub">(planned ${d(x.fgReady)})</span>` : ''}${x.problem ? ` ${pill('low', x.problem)}` : ''}</td><td>${esc(x.demandCovered || '—')}</td></tr>`).join('')}
        ${loose.map((s) => `<tr class="loose"><td>${esc(s.label)}</td><td colspan="13">${pill('low', `${n(s.unallocated)} sheets of ${s.size || '?'} not yet given to a convertor`)} <span class="sub">${kg((s.unallocated * s.sheetG) / 1000)} kg, not counted as boxes</span></td></tr>`).join('')}
        ${r.unplannedKg > 1 ? `<tr class="loose"><td>${esc(r.label)}</td><td colspan="13">${pill('low', `${kg(r.unplannedKg)} kg of coated paper has no sheeting plan`)} <span class="sub">not counted as boxes</span></td></tr>` : ''}</tbody>`;
    }).join('')}
      <tfoot><tr><td colspan="4"><b>Total</b></td><td class="n"><b>${n(rows.reduce((a, x) => a + x.sheets, 0))}</b></td><td colspan="3"></td><td class="n"><b>${n(rows.reduce((a, x) => a + x.boxes, 0))}</b></td><td colspan="2"></td><td class="n"><b>${rows.every((x) => x.boxesAtPast != null) ? n(rows.reduce((a, x) => a + x.boxesAtPast, 0)) : '—'}</b></td><td colspan="2"></td></tr></tfoot>`;
  }
  const pastOf = (sku) => P.pastYield.find((y) => y.sku === sku);
  const routes = [...P.routes].sort((a, b) => String(a.skuCode).localeCompare(String(b.skuCode)) || (b.upsPerKg || 0) - (a.upsPerKg || 0));
  $('routes-table').innerHTML = routes.length ? `<thead><tr><th>SKU</th><th>Sheet size</th><th>Convertor</th><th class="n">Ups per sheet</th><th class="n">Sheet weight, g</th><th class="n">Ups per kg</th><th class="n">Boxes per MT of sheets</th><th class="n">Wastage</th><th class="n">Lead days</th><th>Past lots, per kg</th></tr></thead>
    <tbody>${routes.map((r) => `<tr><td>${r.sku ? `${dot(r.sku)} ${esc(skuName(r.sku))}` : esc(r.skuCode)}</td><td>${esc(r.size || '—')}</td><td>${esc(r.convertor || '—')}${r.active ? '' : ' <span class="pill muted">not active</span>'}</td><td class="n">${r.ups}</td><td class="n">${one(r.sheetG)}</td>
      <td class="n"><b>${one(r.upsPerKg)}</b></td><td class="n">${r.upsPerKg ? n(r.upsPerKg * 1000) : '—'}</td><td class="n">${r.wastage ? `${(r.wastage * 100).toFixed(1)}%` : '<span class="sub">none set</span>'}</td><td class="n">${r.leadDays ?? '<span class="sub">10 assumed</span>'}</td>
      <td>${pastOf(r.sku) ? `${one(pastOf(r.sku).perKg)} <span class="sub">(${pastOf(r.sku).lots} lot${pastOf(r.sku).lots > 1 ? 's' : ''}, all sizes)</span>` : '<span class="sub">no past lot</span>'}</td></tr>`).join('')}</tbody>`
    : '<tr><td class="empty">No routes in the Conversion Routes table.</td></tr>';
}

// ---------- plan vs actual ----------
function renderActual() {
  const rows = model.plan.runs.filter((r) => r.state === 'handed').sort((a, b) => ((b.inDate || '') < (a.inDate || '') ? -1 : 1));
  if (!rows.length) {
    $('actual-table').innerHTML = '<tr><td class="empty">No coating run has been handed over yet. Enter a run\'s MTN number in the Coating Plan once its reels leave the coater, and it shows up here.</td></tr>';
    return;
  }
  const late = (planned, actual) => {
    if (!planned || !actual) return '';
    const k = daysBetween(planned, actual);
    return k > 0 ? ` ${pill('short', `${k}d late`)}` : k < 0 ? ` ${pill('ok', `${-k}d early`)}` : ` ${pill('ok', 'on time')}`;
  };
  const list = (items) => items.map(([sku, v]) => `<div>${sku ? `${dot(sku)} ${esc(skuName(sku))}` : 'No SKU'} <b>${n(v)}</b></div>`).join('') || '—';
  $('actual-table').innerHTML = `<thead><tr><th>Run</th><th>MTN</th><th>Where it is now</th><th>Boxes planned</th><th>Made so far</th><th>Still to come</th><th class="n">Expected vs plan</th>
      <th>Coated paper, kg: plan → on MTN</th><th>Out of coating: plan → MTN date</th><th>FG ready: plan → actual</th></tr></thead><tbody>${rows.map((r) => {
    const a = r.actual;
    const planned = r.planned.reduce((s, x) => s + x.boxes, 0);
    const lead = `<td><b>${esc(r.label)}</b> <span class="sub">${esc(r.coater || '')}</span></td>`;
    if (!a) return `<tr>${lead}<td>${esc(r.mtn || '—')}</td><td>${pill('short', r.problem || 'Not traced')}</td><td>${list(r.planned.map((x) => [x.sku, x.boxes]))}</td><td colspan="3"></td><td>${kg(r.coatedKg)}</td><td>${d(r.outDate)}</td><td>${d(r.fgPlanned)}</td></tr>`;
    const known = a.lots > 0 && (a.stage === 'In conversion' || a.finished); // all of its paper is with convertors
    const pct = known && planned ? (a.boxesMade + a.boxesToCome) / planned : null;
    return `<tr>${lead}<td>${a.mtnNumbers.map(esc).join(', ')}</td><td>${a.finished ? pill('ok', 'Converted') : esc(a.stage)}</td>
      <td>${list(r.planned.map((x) => [x.sku, x.boxes]))}</td><td>${list(a.bySku.map((x) => [x.sku, x.made]))}</td><td>${a.boxesToCome ? list(a.bySku.filter((x) => x.toCome).map((x) => [x.sku, x.toCome])) : '0'}</td>
      <td class="n">${pct == null ? '<span class="sub">in progress</span>' : pill(pct < 0.9 ? 'low' : 'ok', `${Math.round(pct * 100)}%`)}</td>
      <td>${kg(r.coatedKg)}${arrow}${kg(a.paperKg)}</td><td>${d(r.outDate)}${arrow}${d(a.mtnDate)}${late(r.outDate, a.mtnDate)}</td>
      <td>${d(r.fgPlanned)}${arrow}${a.fgDate ? `${a.finished ? '' : 'exp. '}${d(a.fgDate)}${late(r.fgPlanned, a.fgDate)}` : '—'}</td></tr>`;
  }).join('')}</tbody>`;
}

function renderHow() {
  const p = model.params;
  $('how-list').innerHTML = [
    'The plan is read from the Production Plan base: Paper Procurement and the RM Log (what is bought), Coating Plan (runs), Paper Allocations and RM Allocations (what is reserved for each run), Sheeting Plan and Conversion Plan.',
    'A conversion plan counts as planned boxes while its coating run has no MTN number and neither is Cancelled. Boxes are sheets × ups, less the route\'s wastage where one is set. Sheets not yet given to a convertor, and coated paper with no sheeting plan, are not counted.',
    'Once a run\'s MTN number is entered, its boxes stop counting as plan. The real lot is counted instead, as it moves through MTN_Log, Sheeting_Log and Conversion_Log, and the run moves to "Plan vs actual".',
    'A run that has not started cannot begin before today, or before the paper and RM reserved for it arrive. If either is later than its In Date, the run and everything after it move out by the same number of days.',
    'Paper or RM whose expected date has passed without being marked Received is assumed to arrive today at the earliest.',
    `"To buy" is what a run needs, less what is reserved for it, less free stock that fits (same paper type and deckle, or the same RM). "Order by" is the run's In Date less ${p.paperLeadDays} days for paper and ${p.rmLeadDays} days for RM.`,
    'The material calendar shows stock arriving and coating runs using it, in date order. Runs already handed over are left out, with the stock that was reserved for them.',
    '"Ups per kg" is boxes per kg of sheets, as in Airtable. "Per kg of base paper" divides the same boxes by the base paper behind those sheets, so it is higher: coating adds weight. "Past lots, per kg" is what completed lots of that SKU really gave per kg of coated paper received at the sheeter.',
    'On the Serviceability page, planned boxes are counted only in the "Full pipeline" view, at 40% confidence.',
    `"Still to plan" is the extra production needed so that each SKU never drops below its safety stock (zero where none is set) over the next ${p.horizonWeeks} weeks. Paper not yet assigned to a SKU is left out.`,
    model.planSource === 'plan'
      ? 'Planned supply now comes from the Production Plan base. The older Forward Projection coating plan is no longer counted, so nothing is counted twice.'
      : 'While the Production Plan has no coating run, the older Forward Projection coating plan still feeds the "Full pipeline" view on the Serviceability page. It stops being counted as soon as the first run is entered here.',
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
