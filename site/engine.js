// Serviceability engine. Pure functions shared by the build (Node) and the page (browser).
// Works on the model produced by scripts/model.mjs.

export const STAGES = [
  { key: 'fg_wh', label: 'FG at warehouse', short: 'Warehouse FG', conf: 1.0 },
  { key: 'fg_conv', label: 'FG at convertors', short: 'Convertor FG', conf: 1.0 },
  { key: 'conversion', label: 'In conversion', short: 'Converting', conf: 0.9 },
  { key: 'sheets', label: 'Sheets at sheeter', short: 'Sheets', conf: 0.8 },
  { key: 'reels_sheeter', label: 'Reels at sheeter (not sheeted)', short: 'Reels @ sheeter', conf: 0.7 },
  { key: 'reels_coater', label: 'Coated reels at coater', short: 'Reels @ coater', conf: 0.6 },
  { key: 'coating_plan', label: 'Planned production', short: 'Plan', conf: 0.4 },
];
export const STAGE_INDEX = Object.fromEntries(STAGES.map((s, i) => [s.key, i]));

// Confidence levels offered on the page, each = "count every stage at or above this".
export const CONFIDENCE_LEVELS = [
  { value: 0.9, label: 'Firm — FG + lots in conversion' },
  { value: 0.7, label: 'Probable — up to reels at the sheeter' },
  { value: 0.4, label: 'Full pipeline — incl. planned production' },
];

// ---------- dates (ISO yyyy-mm-dd strings, calendar arithmetic in UTC) ----------
const DAY = 86400000;
export const toDate = (iso) => new Date(`${iso}T00:00:00Z`);
export const toISO = (d) => d.toISOString().slice(0, 10);
export const addDays = (iso, n) => toISO(new Date(toDate(iso).getTime() + Math.round(n) * DAY));
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / DAY);
export const maxISO = (a, b) => (a > b ? a : b);
export function mondayOf(iso) {
  const d = toDate(iso);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  return addDays(iso, -dow);
}
export function weekStarts(today, n) {
  const m = mondayOf(today);
  return Array.from({ length: n }, (_, i) => addDays(m, i * 7));
}
export function weekIndex(weeks, iso) {
  if (iso < weeks[0]) return 0;
  const i = Math.floor(daysBetween(weeks[0], iso) / 7);
  return i; // may be >= weeks.length (beyond horizon)
}

// ---------- unit conversion ----------
export function parseSize(s) {
  const m = String(s || '').match(/(\d{3,4})\s*[x×X]\s*(\d{3,4})/);
  return m ? { l: +m[1], w: +m[2], key: `${m[1]}x${m[2]}` } : null;
}
export const kgPerSheet = (size, gsm) => (size.l * size.w * gsm) / 1e9;

// FG units one kg of sheeted/coated paper yields for a SKU (null if the size can't make it).
export function unitsPerKg(model, sku, sizeKey) {
  const p = model.params;
  const sizes = sku.sizes?.length ? sku.sizes : [];
  if (sizeKey && sizes.length && !sizes.includes(sizeKey)) return null;
  const size = parseSize(sizeKey || sizes[0]) || parseSize('1120x630');
  const ups = sku.ups || 0;
  if (!ups) return null;
  return (1 / kgPerSheet(size, p.gsm)) * ups * (1 - p.convertorWastage);
}

// ---------- board ----------
// opts: { minConf, includeForecast, forecastConfidences: [...], usePool }
export function computeBoard(model, opts) {
  const weeks = weekStarts(model.today, model.params.horizonWeeks);
  const W = weeks.length;
  const bucket = (iso) => Math.min(weekIndex(weeks, iso), W); // W = "later"
  const rows = model.skus.map((sku) => {
    const supply = Array(W + 1).fill(0);
    const supplyByStage = STAGES.map(() => Array(W + 1).fill(0));
    const firm = Array(W + 1).fill(0);
    const fc = Array(W + 1).fill(0);
    for (const it of model.supply) {
      if (it.sku !== sku.id || it.conf < opts.minConf) continue;
      const b = bucket(it.ready);
      supply[b] += it.units;
      supplyByStage[STAGE_INDEX[it.stage]][b] += it.units;
    }
    for (const d of model.demand) {
      if (d.sku !== sku.id) continue;
      if (d.type === 'po') firm[bucket(d.date)] += d.qty;
      else if (opts.includeForecast && opts.forecastConfidences.includes(d.confidence)) {
        for (const part of spreadMonth(d.month, model.today, weeks)) fc[Math.min(part.w, W)] += d.qty * part.share;
      }
    }
    // Flexible pool: unassigned sheets/reels, convertible to this SKU if the size fits.
    const pool = Array(W + 1).fill(0);
    if (opts.usePool) {
      for (const it of model.pool) {
        if (it.conf < opts.minConf) continue;
        const upk = unitsPerKg(model, sku, it.size);
        if (upk) pool[bucket(it.ready)] += it.kg * upk;
      }
    }
    const projected = [];
    let cs = 0, cd = 0, cp = 0;
    for (let w = 0; w <= W; w++) {
      cs += supply[w]; cd += firm[w] + fc[w]; cp += pool[w];
      projected.push(cs - cd);
    }
    // ATP: what can still be promised in week w without starving a later commitment.
    const atp = Array(W + 1);
    let run = Infinity;
    for (let w = W; w >= 0; w--) { run = Math.min(run, projected[w]); atp[w] = run; }
    const poolCum = [];
    cp = 0;
    for (let w = 0; w <= W; w++) { cp += pool[w]; poolCum.push(cp); }
    const status = projected.map((v) => (v < 0 ? 'short' : v < (sku.safety || 0) ? 'low' : 'ok'));
    return { sku, supply, supplyByStage, firm, forecast: fc, projected, atp, pool, poolCum, status };
  });
  return { weeks, rows };
}

// Even split of a monthly forecast over the weeks of that month still ahead of today.
export function spreadMonth(month, today, weeks) {
  const start = `${month}-01`;
  const [y, m] = month.split('-').map(Number);
  const next = toISO(new Date(Date.UTC(y, m, 1))); // first day of the following month
  const from = maxISO(start, today);
  if (from >= next) return [];
  const days = daysBetween(from, next);
  const parts = new Map();
  for (let i = 0; i < days; i++) {
    const w = weekIndex(weeks, addDays(from, i));
    parts.set(w, (parts.get(w) || 0) + 1 / days);
  }
  return [...parts].map(([w, share]) => ({ w, share }));
}

// ---------- forecast cover ----------
// Assume every month's forecast turns into orders. Per SKU and month, how much of what is
// still to ship is already covered by stock and lots in process (supply at or above
// opts.minConf). Supply is used up in order of readiness, month by month, with open POs
// counted inside their month. Overdue POs and past months fall into the current month.
export function forecastCover(model, opts) {
  const thisMonth = model.today.slice(0, 7);
  const out = { cells: new Map(), spare: new Map() };
  for (const sku of model.skus) {
    const buckets = new Map();
    const at = (m) => {
      const k = !m || m < thisMonth ? thisMonth : m;
      if (!buckets.has(k)) buckets.set(k, { month: k, gross: 0, dispatched: 0, openPo: 0 });
      return buckets.get(k);
    };
    for (const g of model.forecastGrid || []) if (g.sku === sku.id) { const x = at(g.month); x.gross += g.gross; x.dispatched += g.dispatched || 0; }
    for (const d of model.demand) if (d.type === 'po' && d.sku === sku.id) at(d.month || d.date.slice(0, 7)).openPo += d.qty;
    const items = model.supply
      .filter((it) => it.sku === sku.id && it.conf >= opts.minConf && it.units > 0)
      .sort((a, b) => (a.ready < b.ready ? -1 : a.ready > b.ready ? 1 : STAGE_INDEX[a.stage] - STAGE_INDEX[b.stage]))
      .map((it) => ({ stage: it.stage, ready: it.ready, left: it.units }));
    let i = 0;
    for (const m of [...buckets.keys()].sort()) {
      const x = buckets.get(m);
      x.need = Math.max(x.gross - x.dispatched, x.openPo, 0);
      x.covered = 0; x.late = 0; x.byStage = {};
      let want = x.need;
      while (want > 0.5 && i < items.length) {
        const it = items[i];
        const take = Math.min(want, it.left);
        x.covered += take;
        x.byStage[it.stage] = (x.byStage[it.stage] || 0) + take;
        if (it.ready > `${m}-31`) x.late += take;
        want -= take; it.left -= take;
        if (it.left <= 0.5) i++;
      }
      x.short = Math.max(0, x.need - x.covered);
      out.cells.set(`${sku.id}|${m}`, x);
    }
    out.spare.set(sku.id, items.reduce((a, it) => a + Math.max(0, it.left), 0));
  }
  return out;
}

// ---------- order promise ----------
// order: { sku, qty, date }. Returns status, qty by date, earliest full date, the confidence needed.
export function promise(model, opts, order) {
  const sku = model.skus.find((s) => s.id === order.sku);
  if (!sku || !(order.qty > 0) || !order.date) return null;
  const evalAt = (minConf, usePool) => {
    const board = computeBoard(model, { ...opts, minConf, usePool });
    const row = board.rows.find((r) => r.sku.id === sku.id);
    const W = board.weeks.length;
    const wi = Math.min(weekIndex(board.weeks, order.date), W);
    const avail = (w) => Math.max(0, row.atp[w] + (usePool ? row.poolCum[w] : 0));
    let earliest = null;
    for (let w = 0; w < W; w++) if (avail(w) >= order.qty) { earliest = board.weeks[w]; break; }
    return { board, row, wi, byDate: avail(wi), earliest };
  };
  const main = evalAt(opts.minConf, opts.usePool);
  // Highest confidence level at which the full quantity is covered by the date.
  let coveredAt = null;
  for (const lvl of [1.0, 0.9, 0.8, 0.7, 0.6, 0.4]) {
    if (lvl < opts.minConf) break;
    const r = evalAt(lvl, false);
    if (r.byDate >= order.qty) { coveredAt = { conf: lvl, pool: false }; break; }
  }
  if (!coveredAt && opts.usePool) {
    for (const lvl of [0.8, 0.7, 0.6, 0.4]) {
      if (lvl < opts.minConf) break;
      if (evalAt(lvl, true).byDate >= order.qty) { coveredAt = { conf: lvl, pool: true }; break; }
    }
  }
  const status = main.byDate >= order.qty ? 'yes' : main.byDate > 0 ? 'partial' : 'no';
  // Where the stock by the date comes from (gross supply up to that week, by stage).
  const sources = STAGES.map((s, i) => ({
    stage: s, units: main.row.supplyByStage[i].slice(0, main.wi + 1).reduce((a, b) => a + b, 0),
  })).filter((x) => x.units > 0);
  const committedBefore = main.row.firm.slice(0, main.wi + 1).reduce((a, b) => a + b, 0);
  const forecastBefore = main.row.forecast.slice(0, main.wi + 1).reduce((a, b) => a + b, 0);
  return {
    sku, status, qty: order.qty, date: order.date, weekOf: main.board.weeks[Math.min(main.wi, main.board.weeks.length - 1)],
    byDate: Math.floor(main.byDate), earliest: main.earliest, coveredAt, sources, committedBefore, forecastBefore,
    poolByDate: opts.usePool ? Math.floor(main.row.poolCum[main.wi]) : 0,
  };
}

// ---------- production plan ----------
// Boxes one MT of paper gives for a SKU: the planner's figure from the Production Plan
// base when it is there, else worked out from sheet size, GSM, ups and wastage.
export function boxesPerMt(model, sku) {
  if (sku.boxesPerMt) return sku.boxesPerMt;
  const upk = unitsPerKg(model, sku, null);
  return upk ? upk * 1000 * (1 - model.params.sheeterWastage) : null;
}

// Plan against demand, week by week. Everything already assigned to a SKU counts (FG, lots
// in conversion, sheets, reels at the sheeter), then the planned conversions on top.
// opts: { includeForecast, forecastConfidences }
// Per SKU: balance without and with the plan, and the extra boxes still to plan ("toPlan")
// so the balance never drops below safety stock, grouped by month and back-scheduled.
export function computePlan(model, opts) {
  const board = computeBoard(model, { ...opts, minConf: 0, usePool: false });
  const { weeks } = board;
  const W = weeks.length;
  const pi = STAGE_INDEX.coating_plan;
  const lead = model.params.planLeadDays ?? 19;
  const paperLead = model.params.paperLeadDays ?? 14;
  const rows = board.rows.map((r) => {
    const floor = r.sku.safety || 0;
    const planned = r.supplyByStage[pi];
    const pipeline = [], demand = [], without = [], withPlan = [], toPlan = [];
    let cPipe = 0, cPlan = 0, cDem = 0, covered = 0;
    for (let w = 0; w <= W; w++) {
      pipeline.push(r.supply[w] - planned[w]);
      demand.push(r.firm[w] + r.forecast[w]);
      cPipe += pipeline[w]; cPlan += planned[w]; cDem += demand[w];
      without.push(cPipe - cDem);
      withPlan.push(cPipe + cPlan - cDem);
      const need = Math.max(0, floor - withPlan[w]); // total extra boxes needed by the end of week w
      toPlan.push(Math.max(0, need - covered));
      covered = Math.max(covered, need);
    }
    const status = (v) => (v < 0 ? 'short' : v < floor ? 'low' : 'ok');
    const perMt = boxesPerMt(model, r.sku);
    const byMonth = new Map();
    for (let w = 0; w < W; w++) {
      if (toPlan[w] <= 0.5) continue;
      const m = addDays(weeks[w], 3).slice(0, 7); // a week belongs to the month its Thursday falls in
      const g = byMonth.get(m) || { month: m, boxes: 0, neededBy: weeks[w] };
      g.boxes += toPlan[w];
      byMonth.set(m, g);
    }
    const suggestions = [...byMonth.values()].map((g) => {
      const startBy = addDays(g.neededBy, -lead);
      const late = startBy < model.today;
      const orderPaperBy = addDays(startBy, -paperLead);
      return { ...g, paperMt: perMt ? g.boxes / perMt : null, startBy, late, earliestReady: late ? addDays(model.today, lead) : g.neededBy, orderPaperBy, paperLate: orderPaperBy < model.today };
    });
    const inHorizon = toPlan.slice(0, W).reduce((a, b) => a + b, 0);
    return {
      sku: r.sku, floor, pipeline, planned, demand, without, withPlan, toPlan, suggestions,
      statusWithout: without.map(status), statusWith: withPlan.map(status),
      plannedTotal: planned.reduce((a, b) => a + b, 0), toPlanTotal: inHorizon, toPlanLater: toPlan[W],
      toPlanMt: perMt ? inHorizon / perMt : null, boxesPerMt: perMt,
    };
  });
  return { weeks, rows, leadDays: lead, paperLeadDays: paperLead };
}
