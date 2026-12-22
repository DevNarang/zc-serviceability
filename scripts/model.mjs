// Turns raw Airtable rows into the serviceability model: supply items (FG-equivalent,
// dated, with confidence), the flexible pool (unassigned paper in kg), demand, lots in
// flight, the production plan (materials, coating, sheeting, conversion) and data-health alerts.
import { addDays, daysBetween, maxISO, parseSize, kgPerSheet } from '../site/engine.js';
import { DEFAULTS, TABLES } from './config.mjs';

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const first = (v) => (Array.isArray(v) ? v[0] : v) ?? null;
const num = (v) => {
  const x = Array.isArray(v) ? v.reduce((a, b) => a + (+b || 0), 0) : +v;
  return Number.isFinite(x) ? x : 0;
};
const lotKey = (s) => String(s || '').toUpperCase().replace(/\s+/g, '');
const fmt = (n) => Math.round(n).toLocaleString('en-IN');
const SEV = { critical: 0, serious: 1, warning: 2, info: 3 };

export function buildModel(raw, { today, params: p0 = DEFAULTS, generatedAt = new Date().toISOString() }) {
  const P = { ...p0 };
  const alerts = [];
  const alert = (severity, area, message) => alerts.push({ severity, area, message });
  const T = (k) => raw[k] || [];

  // ---------- facilities ----------
  const facilities = T('facilities').filter((f) => f.name).map((f) => ({
    id: f.id, name: String(f.name).trim(), type: f.type || null, city: f.city || null,
    wastage: f.wastage ?? null, leadDays: f.leadDays ?? null, transitIn: f.transitIn ?? null,
    sheetDays: [f.sheetDays0 ?? null, f.sheetDays5 ?? null, f.sheetDays15 ?? null],
    aliases: String(f.aliases || '').split(',').map((s) => s.trim()).filter(Boolean),
  }));
  const facById = new Map(facilities.map((f) => [f.id, f]));
  const facByName = new Map();
  for (const f of facilities) for (const n of [f.name, ...f.aliases]) facByName.set(norm(n), f);
  const unknownFac = new Set();
  const resolveFac = (name) => {
    if (!name) return null;
    const f = facByName.get(norm(name));
    if (!f) unknownFac.add(String(name).trim());
    return f || null;
  };
  const warehouse = facilities.find((f) => f.type === 'Warehouse') || null;
  const defSheeter = resolveFac(P.defaultSheeter);
  const defConv = resolveFac(P.defaultConvertor);
  const transitInto = (f) => f?.transitIn ?? P.transitDays;
  const leadOf = (f) => f?.leadDays ?? P.convertorLeadDays;
  const convWaste = (f) => f?.wastage ?? P.convertorWastage;
  const sheetWaste = (f) => f?.wastage ?? P.sheeterWastage;
  const sheetingDays = (f, mt) => {
    const [a, b, c] = f?.sheetDays || [];
    return (mt <= 5 ? a : mt <= 15 ? b : c) ?? P.sheetingDays;
  };
  // Pipeline timing for unassigned paper once it is sheeted: to convertor + conversion.
  const sheetsToFG = transitInto(defConv) + leadOf(defConv);

  // ---------- SKUs ----------
  const skus = T('skus').filter((s) => s.code).map((s) => ({
    id: s.id, code: s.code, name: s.type || s.code, client: s.client || null,
    ups: num(s.ups) || null, safety: num(s.safety),
    sizes: String(s.sizes || '').split(',').map((x) => parseSize(x)?.key).filter(Boolean),
  }));
  const skuById = new Map(skus.map((s) => [s.id, s]));
  for (const s of skus) if (!s.ups) alert('serious', 'Masters', `SKU ${s.code} has no "Ups per Sheet" — sheets and reels can't be converted to ${s.name} units.`);
  // Sheeting_Log allocates to the legacy FG_SKU_Master; map those by name ("BT Croissant Box" -> Croissant Box).
  const legacySku = new Map();
  for (const l of T('fgSkuMaster')) {
    const hit = skus.find((s) => norm(l.name).includes(norm(s.name)) || norm(l.name) === norm(s.code));
    if (hit) legacySku.set(l.id, hit.id);
  }

  const gsms = T('sheeting').map((s) => num(s.gsm)).filter((g) => g > 0).sort((a, b) => a - b);
  if (gsms.length) P.gsm = gsms[Math.floor(gsms.length / 2)];

  // ---------- FG ledger ----------
  const IN = new Set(['Opening Balance', 'Produced', 'Adjustment +']);
  const OUT = new Set(['Dispatched to Customer', 'Rejected / Damaged', 'Adjustment -']);
  const moves = [];
  for (const m of T('movements')) {
    const fac = facById.get(first(m.facility));
    const sku = first(m.sku);
    const qty = num(m.qty);
    if (!fac || !skuById.has(sku) || !m.type || !m.date || !qty) {
      alert('warning', 'FG ledger', `FG movement #${m.num ?? '?'} is missing a date, facility, SKU, type or quantity — it is ignored.`);
      continue;
    }
    const to = facById.get(first(m.transferTo)) || null;
    if (m.type === 'Transfer' && !to) {
      alert('serious', 'FG ledger', `FG movement #${m.num} is a Transfer with no "Transfer To" — the stock leaves ${fac.name} but arrives nowhere.`);
    }
    moves.push({ num: m.num, date: m.date, fac, to, sku, type: m.type, qty, lot: m.lot || null, po: m.po || null });
  }
  moves.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const balancesAsOf = (date) => {
    const bal = new Map();
    const add = (f, sku, q) => { const k = `${f.id}|${sku}`; bal.set(k, (bal.get(k) || 0) + q); };
    for (const m of moves) {
      if (date && m.date > date) break;
      if (IN.has(m.type)) add(m.fac, m.sku, m.qty);
      else if (OUT.has(m.type)) add(m.fac, m.sku, -m.qty);
      else if (m.type === 'Transfer') { add(m.fac, m.sku, -m.qty); if (m.to) add(m.to, m.sku, m.qty); }
    }
    return bal;
  };
  const bal = balancesAsOf(null);
  const lotDone = new Map();
  const producedNoLot = new Map();
  const poShipped = new Map();
  for (const m of moves) {
    if ((m.type === 'Produced' || m.type === 'Opening Balance') && m.lot) lotDone.set(lotKey(m.lot), (lotDone.get(lotKey(m.lot)) || 0) + m.qty);
    if (m.type === 'Produced' && !m.lot) { const k = `${m.fac.id}|${m.sku}`; producedNoLot.set(k, (producedNoLot.get(k) || 0) + m.qty); }
    if (m.type === 'Dispatched to Customer' && m.po) { const k = `${lotKey(m.po)}|${m.sku}`; poShipped.set(k, (poShipped.get(k) || 0) + m.qty); }
  }

  const supply = [];
  const pool = [];
  // Per location and SKU: which lots the stock is made of, and when it last moved.
  const lotBal = new Map();
  const lastMove = new Map();
  for (const m of moves) {
    const addLot = (f, q) => {
      const k = `${f.id}|${m.sku}`;
      const lots = lotBal.get(k) || new Map();
      const lot = m.lot ? String(m.lot).trim() : '(no lot)';
      lots.set(lot, (lots.get(lot) || 0) + q);
      lotBal.set(k, lots);
      if (!lastMove.has(k) || lastMove.get(k) < m.date) lastMove.set(k, m.date);
    };
    if (IN.has(m.type)) addLot(m.fac, m.qty);
    else if (OUT.has(m.type)) addLot(m.fac, -m.qty);
    else if (m.type === 'Transfer') { addLot(m.fac, -m.qty); if (m.to) addLot(m.to, m.qty); }
  }
  const fgStock = [];
  for (const [k, q] of bal) {
    const [fid, sku] = k.split('|');
    const fac = facById.get(fid);
    const byLot = [...(lotBal.get(k) || new Map())].filter(([, v]) => Math.abs(v) > 0.5).map(([lot, v]) => ({ lot, qty: v })).sort((a, b) => b.qty - a.qty);
    fgStock.push({ facility: fac.name, facilityType: fac.type, sku, qty: q, lastMove: lastMove.get(k) || null, byLot });
    if (q < -0.5) alert('critical', 'FG ledger', `Ledger shows ${fmt(q)} ${skuById.get(sku)?.name} at ${fac.name} — more went out than was logged in.`);
    if (q <= 0) continue;
    const isWh = fac.type === 'Warehouse';
    supply.push({
      stage: isWh ? 'fg_wh' : 'fg_conv', sku, units: q, conf: 1,
      ready: isWh ? today : addDays(today, transitInto(warehouse)), facility: fac.name, ref: 'FG ledger',
    });
  }

  // ---------- lots in conversion ----------
  const transferById = new Map(T('transfers').map((t) => [t.id, t]));
  const allocByLot = new Map();
  for (const a of T('allocations')) for (const l of a.lot || []) allocByLot.set(l, (allocByLot.get(l) || 0) + num(a.qty));
  const lots = T('conversion').map((c) => {
    const t = transferById.get(first(c.transfer));
    const sku = skuById.get(first(c.sku)) || null;
    const facName = first(c.convertor) || t?.convertor || null;
    const fac = resolveFac(facName);
    const sheets = num(c.sheets) || num(t?.sheets);
    const ups = num(c.ups) || sku?.ups || 0;
    const expectedNet = Math.round(sheets * ups * (1 - convWaste(fac)));
    const status = String(c.status || '').trim() || 'Not set';
    const completed = /^completed/i.test(status);
    const keys = [...new Set([lotKey(c.code), lotKey(t?.code)].filter(Boolean))];
    const logged = keys.reduce((s, k) => s + (lotDone.get(k) || 0), 0);
    const done = Math.max(logged, num(c.actualUnits));
    const received = first(c.received) || t?.date || null;
    const planned = c.expectedDate || (received ? addDays(received, leadOf(fac)) : null);
    return {
      id: c.id, code: c.code || t?.code || '?', sku: sku?.id || null, skuName: sku?.name || '—',
      convertor: fac?.name || facName || '—', facId: fac?.id || null, sheets, ups, expectedNet, done,
      remaining: completed ? 0 : Math.max(0, expectedNet - done), status, completed, received,
      planned, plannedAssumed: !c.expectedDate, actualUnits: num(c.actualUnits) || null,
      allocated: allocByLot.get(c.id) || 0,
    };
  });
  // "Produced" logged without a lot code: take it off the oldest open lot at that convertor.
  for (const [k, q0] of producedNoLot) {
    let q = q0;
    const [fid, sku] = k.split('|');
    for (const l of lots.filter((x) => x.facId === fid && x.sku === sku && x.remaining > 0).sort((a, b) => (a.received || '') < (b.received || '') ? -1 : 1)) {
      const take = Math.min(q, l.remaining);
      l.remaining -= take; l.done += take; q -= take;
      if (q <= 0) break;
    }
  }
  for (const l of lots) {
    l.overdue = !l.completed && l.remaining > 0 && !!l.planned && l.planned < today;
    l.daysLate = l.overdue ? daysBetween(l.planned, today) : 0;
    if (!l.sku) alert('warning', 'Conversion', `Lot ${l.code} has no Output SKU — its ${fmt(l.expectedNet)} units are not counted.`);
    if (l.overdue) alert('serious', 'Conversion', `Lot ${l.code} at ${l.convertor} was due ${l.planned} and is "${l.status}" — ${l.daysLate} day(s) late. Assumed to land in ${P.overdueBufferDays} days.`);
    if (!l.completed && /partial/i.test(l.status) && !l.actualUnits && l.remaining > 0) alert('warning', 'Conversion', `Lot ${l.code} is "${l.status}" but has no Actual Units in Conversion_Log. "Still to come" (${fmt(l.remaining)}) assumes only the ${fmt(l.done)} units logged in FG_Movements were made — if earlier output from this lot was already dispatched, it is overstated. Enter the units made so far.`);
    if (!l.completed && !l.planned) alert('warning', 'Conversion', `Lot ${l.code} has no expected output date or received date — timed at today + convertor lead time.`);
    if (l.completed && l.actualUnits && l.allocated > l.actualUnits * 1.001) alert('serious', 'Dispatch', `PO allocations against lot ${l.code} (${fmt(l.allocated)}) exceed what it produced (${fmt(l.actualUnits)}).`);
    if (l.remaining > 0 && l.sku) {
      const fac = facById.get(l.facId);
      const ready = l.overdue ? addDays(today, P.overdueBufferDays) : (l.planned || addDays(today, leadOf(fac)));
      supply.push({ stage: 'conversion', sku: l.sku, units: l.remaining, conf: 0.9, ready, facility: l.convertor, ref: l.code });
    }
  }

  // ---------- sheets & reels at the sheeter ----------
  // Built from the logs only: Sheeting_Log (sheets made) minus Convertor_Transfers (sheets
  // sent), with MTN_Log giving the reel weight of lots that are not sheeted yet.
  const sizeOf = (s) => parseSize(s?.lot) || (first(s?.deckle) && s?.cutWidth ? parseSize(`${first(s.deckle)}x${s.cutWidth}`) : null);
  const fallbackSize = parseSize('1120x630');
  const mtnById = new Map(T('mtn').map((m) => [m.id, m]));
  const sheetRows = T('sheeting').filter((s) => s.lot);
  const flow = new Map(sheetRows.map((s) => [s.id, { made: num(s.sheetsActual), sent: 0 }]));
  // Take each transfer's sheets off the lots it is linked to. One-lot transfers go first, so
  // a transfer shared by several lots only draws what each of them still has.
  const xfers = T('transfers').filter((t) => num(t.sheets) > 0)
    .sort((x, y) => (x.lots || []).length - (y.lots || []).length || String(x.date || '').localeCompare(String(y.date || '')));
  const drawsByTransfer = new Map(); // transfer id -> [{ id: sheeting lot, sheets }], plus sheets it could not place
  for (const t of xfers) {
    const linkedIds = (t.lots || []).filter((id) => flow.has(id));
    const linked = linkedIds.map((id) => flow.get(id));
    let need = num(t.sheets);
    if (!linked.length) {
      alert('warning', 'Sheeting', `Convertor transfer ${t.code || '?'} (${fmt(need)} sheets) is not linked to a sheeting lot, so its sheets are not taken off the sheeter's stock.`);
      continue;
    }
    const draws = [];
    linked.forEach((l, i) => { const take = Math.min(need, Math.max(0, l.made - l.sent)); l.sent += take; need -= take; if (take > 0) draws.push({ id: linkedIds[i], sheets: take }); });
    if (t.id) drawsByTransfer.set(t.id, { draws, unplaced: need });
    if (need > Math.max(0.5, P.sheetTolerance * num(t.sheets))) {
      alert('serious', 'Sheeting', `Convertor transfer ${t.code || '?'} sent ${fmt(num(t.sheets))} sheets — ${fmt(need)} more than its linked sheeting lot(s) had left. A lot is missing from the transfer's lot link, or a sheet count is wrong.`);
    }
  }
  const sheetLots = [];
  for (const s of sheetRows) {
    const f = flow.get(s.id);
    const fac = resolveFac(first(s.facility)) || defSheeter;
    const size = sizeOf(s);
    const gsm = num(s.gsm) || P.gsm;
    const skuId = legacySku.get(first(s.allocatedSku)) || null;
    const sku = skuById.get(skuId);
    const status = String(s.status || '').trim() || '—';
    // A lot whose MTN has no number yet reads " - GB/1120x630": label it so it is recognisable.
    const lotName = /^\s*-/.test(s.lot) ? `(no MTN number) ${String(s.lot).replace(/^\s*-\s*/, '')}` : String(s.lot).trim();
    if (norm(s.status).startsWith('not sheeted')) {
      // Expected sheets: typed in Sheeting_Log, else worked out from the MTN's reel weight.
      const mtn = mtnById.get(first(s.mtn));
      let gross = num(s.sheetsExpected);
      const fromMtn = !gross && num(mtn?.kg) > 0;
      if (fromMtn) gross = num(mtn.kg) / Math.max(1, (mtn.sheetingLots || []).length) / kgPerSheet(size || fallbackSize, gsm);
      const sheets = gross * (1 - sheetWaste(fac));
      const kg = sheets * kgPerSheet(size || fallbackSize, gsm);
      const due = gross ? (s.outExpected || addDays(s.inward || mtn?.date || today, sheetingDays(fac, kg / 1000))) : null;
      sheetLots.push({ lot: lotName, status, made: 0, sent: 0, remaining: 0, size: size?.key || null, sheetedOn: null, sku: skuId, expected: gross || null, expectedFromMtn: fromMtn, due, open: true });
      if (!gross) { alert('warning', 'Sheeting', `Sheeting lot ${lotName} is not sheeted and has neither an expected sheet count nor an MTN weight — not counted.`); continue; }
      let atSheeter = due;
      if (atSheeter < today) {
        alert('serious', 'Sheeting', `Sheeting lot ${lotName} was due out ${atSheeter} and is still not sheeted.`);
        atSheeter = addDays(today, P.overdueBufferDays);
      }
      const ready = addDays(atSheeter, sheetsToFG);
      if (sku?.ups) supply.push({ stage: 'reels_sheeter', sku: sku.id, units: sheets * sku.ups * (1 - P.convertorWastage), conf: 0.7, ready, facility: fac?.name, ref: lotName });
      else pool.push({ stage: 'reels_sheeter', kg, sheets, size: size?.key || null, conf: 0.7, ready, facility: fac?.name, ref: lotName });
      continue;
    }
    if (!f.made) alert('warning', 'Sheeting', `Sheeting lot ${lotName} is marked "${status}" but has no actual sheet count — its sheets are not counted.`);
    const rem = f.made - f.sent;
    const open = rem > Math.max(0.5, P.sheetTolerance * f.made);
    const sheetedOn = s.outActual || null;
    sheetLots.push({ lot: lotName, status, made: f.made, sent: f.sent, remaining: rem, size: size?.key || null, sheetedOn, sku: skuId, expected: null, due: null, open });
    if (!open) continue;
    if (sheetedOn && daysBetween(sheetedOn, today) > P.agedSheetDays) {
      alert('warning', 'Sheeting', `${fmt(rem)} sheets of lot ${lotName} are still at the sheeter ${daysBetween(sheetedOn, today)} days after sheeting (${sheetedOn}).`);
    }
    const ready = addDays(today, sheetsToFG);
    if (sku?.ups) supply.push({ stage: 'sheets', sku: sku.id, units: rem * sku.ups * (1 - P.convertorWastage), conf: 0.8, ready, facility: fac?.name || P.defaultSheeter, ref: lotName });
    else pool.push({ stage: 'sheets', kg: rem * kgPerSheet(size || fallbackSize, gsm), sheets: rem, size: size?.key || null, conf: 0.8, ready, facility: fac?.name || P.defaultSheeter, ref: lotName });
  }
  // Reels dispatched on an MTN that has no Sheeting_Log row yet: on the way to the sheeter.
  for (const m of T('mtn')) {
    const label = String(m.number || '').trim() ? m.name : `MTN of ${m.date || 'unknown date'} from ${m.coater || 'unknown coater'}`;
    if (!String(m.number || '').trim()) alert('warning', 'MTN', `The ${label} has no MTN number — its sheeting lot shows up without a lot number.`);
    if ((m.sheetingLots || []).length || !(num(m.kg) > 0)) continue;
    const kg = num(m.kg) * (1 - sheetWaste(defSheeter));
    let atSheeter = addDays(addDays(m.date || today, transitInto(defSheeter)), sheetingDays(defSheeter, num(m.kg) / 1000));
    if (atSheeter < today) atSheeter = addDays(today, P.overdueBufferDays);
    alert('warning', 'Sheeting', `${label} (${fmt(num(m.kg))} kg) has no Sheeting_Log row yet — counted as reels on the way to the sheeter. Add its sheeting lot.`);
    pool.push({ stage: 'reels_sheeter', kg, size: null, conf: 0.7, ready: addDays(atSheeter, sheetsToFG), facility: defSheeter?.name || P.defaultSheeter, ref: label });
  }

  // ---------- boxes per kg of coated paper (completed lots) ----------
  // Each MTN's reel kg is split over the sheeting lots cut from it by sheet area, giving the
  // actual kg per sheet; a completed conversion lot is costed at the rates of the sheets its
  // transfer drew. Best possible = full ups from every sheet at the paper's GSM, no wastage.
  const sheetById = new Map(sheetRows.map((s) => [s.id, s]));
  const kgPerSheetActual = new Map();
  for (const m of T('mtn')) {
    const rows = sheetRows.filter((s) => (m.sheetingLots || []).includes(s.id) || (s.mtn || []).includes(m.id));
    const sized = rows.map((s) => ({ s, size: sizeOf(s), made: num(s.sheetsActual) }));
    if (!(num(m.kg) > 0) || !sized.length || sized.some((x) => !x.size || !(x.made > 0))) continue; // not all sheeted yet
    const area = sized.reduce((a, x) => a + x.made * x.size.l * x.size.w, 0);
    for (const x of sized) kgPerSheetActual.set(x.s.id, (num(m.kg) * x.size.l * x.size.w) / area);
  }
  const poNumberById = new Map(T('pos').map((r) => [r.id, r.po]));
  const posByLot = new Map();
  for (const a of T('allocations')) {
    for (const lotId of a.lot || []) for (const poId of a.po || []) {
      const po = poNumberById.get(poId);
      if (!po) continue;
      const m = posByLot.get(lotId) || new Map();
      m.set(po, (m.get(po) || 0) + num(a.qty));
      posByLot.set(lotId, m);
    }
  }
  const yieldLots = [];
  for (const c of T('conversion')) {
    const l = lots.find((x) => x.id === c.id);
    const sku = skuById.get(l?.sku);
    if (!l?.completed || !l.actualUnits || !sku?.ups) continue;
    const d = drawsByTransfer.get(first(c.transfer));
    if (!d?.draws.length || d.unplaced > 0.5 || d.draws.some((x) => !kgPerSheetActual.has(x.id))) continue;
    const sheets = d.draws.reduce((a, x) => a + x.sheets, 0);
    const kg = d.draws.reduce((a, x) => a + x.sheets * kgPerSheetActual.get(x.id), 0);
    const idealKg = d.draws.reduce((a, x) => { const row = sheetById.get(x.id); return a + x.sheets * kgPerSheet(sizeOf(row), num(row.gsm) || P.gsm); }, 0);
    const perKg = l.actualUnits / kg;
    const best = (sheets * sku.ups) / idealKg;
    const yieldPct = perKg / best;
    const suspect = yieldPct < 0.6 || yieldPct > 1.05;
    if (suspect) alert('warning', 'Conversion', `Lot ${l.code} made ${fmt(l.actualUnits)} boxes from ${fmt(sheets)} sheets (${(l.actualUnits / sheets).toFixed(2)} per sheet; ${sku.name} is ${sku.ups} ups) — check its Actual Units or Ups per Sheet. Left out of the boxes-per-kg averages.`);
    yieldLots.push({
      code: l.code, sku: sku.id, convertor: l.convertor, completedOn: c.actualDate || null, sheets, kg, boxes: l.actualUnits,
      perKg, best, yieldPct, suspect, pos: [...(posByLot.get(c.id) || new Map())].map(([po, qty]) => ({ po, qty })),
    });
  }

  // ---------- production plan (Production Plan base) ----------
  // The plan is a chain: paper lots and RM batches -> coating runs (with lots and batches
  // reserved for them) -> sheeting plans -> conversion plans. A conversion plan counts as
  // planned supply until its coating run has an MTN number; from then on the real lot
  // (MTN -> sheeting -> conversion) is counted instead, and the run is compared with it.
  const unavailable = new Set(raw._unavailable || []);
  const PLAN_TABLES = ['planSkus', 'ppPaper', 'ppRm', 'ppRuns', 'ppPaperAlloc', 'ppRmAlloc', 'ppSheeting', 'ppConv', 'ppRoutes'];
  const planUnreadable = PLAN_TABLES.some((k) => unavailable.has(k));
  const skuByCode = new Map(skus.map((s) => [norm(s.code), s]));
  for (const s of T('planSkus')) {
    const hit = skuByCode.get(norm(s.code));
    if (hit && num(s.boxesPerMt) > 0) hit.boxesPerMt = num(s.boxesPerMt);
  }
  const iso = (v) => { const s = String(first(v) ?? '').slice(0, 10); return /^\d{4}-\d\d-\d\d$/.test(s) ? s : null; };
  const txt = (v) => String(first(v) ?? '').trim() || null;
  const isCancelled = (s) => /^cancel/i.test(s || '');
  const kgTxt = (v) => (Math.abs(v) < 100 ? (Math.round(v * 10) / 10).toLocaleString('en-IN') : fmt(v));
  const MATERIALS = [
    { key: 'rm1', name: 'Pass I RM (1) - Alginate' }, { key: 'rm2', name: 'Pass I RM (2) - Glycerol' }, { key: 'rm3', name: 'Pass II RM' },
  ];
  const rmKey = (name) => (/\(1\)/.test(name || '') ? 'rm1' : /\(2\)/.test(name || '') ? 'rm2' : /pass\s*ii/i.test(name || '') ? 'rm3' : null);
  const coaterKey = (name) => norm(facByName.get(norm(name))?.name || name);

  // Order -> arrival lead time: the median of what the log shows once three rows have both dates.
  const leadFromLog = (rows) => {
    const ds = rows.map((r) => (iso(r.orderDate) && (iso(r.received) || iso(r.expected)) ? daysBetween(iso(r.orderDate), iso(r.received) || iso(r.expected)) : null))
      .filter((x) => x != null && x >= 0).sort((a, b) => a - b);
    return ds.length >= 3 ? ds[Math.floor(ds.length / 2)] : null;
  };
  const paperLeadLog = leadFromLog(T('ppPaper'));
  const rmLeadLog = leadFromLog(T('ppRm'));
  if (paperLeadLog != null) P.paperLeadDays = paperLeadLog;
  if (rmLeadLog != null) P.rmLeadDays = rmLeadLog;
  P.paperLeadFromLog = paperLeadLog != null;
  P.rmLeadFromLog = rmLeadLog != null;

  // Paper lots and RM batches. "arrives" is when the stock can be used: the received date,
  // else the expected date (today, if that date has passed and it is still not received).
  const stockRow = (r, name, extra) => {
    const status = txt(r.status) || 'To order';
    const received = iso(r.received), expected = iso(r.expected);
    const onHand = !!received || /^(received|used)/i.test(status);
    return {
      id: r.id, name, kg: num(r.kg), status, dead: isCancelled(status), supplier: txt(r.supplier), orderDate: iso(r.orderDate), expected, received, onHand,
      arrives: onHand ? (received || (expected && expected < today ? expected : today)) : expected ? maxISO(expected, today) : null,
      overdue: !onHand && !!expected && expected < today, reserved: 0, usedKg: 0, free: 0, uses: [], ...extra,
    };
  };
  const paperLots = T('ppPaper').filter((l) => txt(l.lot) || num(l.kg)).map((l) => stockRow(l, txt(l.lot) || '(no lot name)', { type: txt(l.typeName), deckle: txt(l.deckle), at: txt(l.deliveredTo) }));
  const rmBatches = T('ppRm').filter((b) => txt(b.batch) || num(b.kg)).map((b) => stockRow(b, txt(b.batch) || '(no batch number)', {
    material: rmKey(txt(b.material)), materialName: txt(b.material), at: txt(b.heldAt), usedUp: /^used/i.test(txt(b.status) || ''),
  }));
  const lotById = new Map(paperLots.map((l) => [l.id, l]));
  const batchById = new Map(rmBatches.map((b) => [b.id, b]));

  // Airtable returns rows in no particular order: keep each table in its own numbering.
  const byNo = (rows) => [...rows].sort((a, b) => num(a.no) - num(b.no));
  const runs = byNo(T('ppRuns')).filter((r) => !isCancelled(txt(r.status))).map((r) => {
    const status = txt(r.status) || 'Planned';
    const mtnText = txt(r.mtn);
    const inDate = iso(r.inDate);
    const baseKg = num(r.baseKg);
    return {
      id: r.id, label: `CP-${r.no ?? '?'}`, coater: txt(r.coater), sheeter: txt(r.dispatchTo), inDate, outDate: iso(r.outDate),
      paperType: txt(r.paperType), deckle: txt(r.deckle), treatment: txt(r.treatment), baseKg, coatedKg: num(r.coatedKg) || baseKg,
      rm: MATERIALS.map((m, i) => ({ key: m.key, name: m.name, need: num(r[`rm${i + 1}Need`]), reserved: 0 })),
      status, mtn: mtnText, check: txt(r.check), started: /^started/i.test(status),
      state: mtnText || /^completed/i.test(status) ? 'handed' : (!inDate || !(baseKg > 0)) ? 'incomplete' : 'open',
      paperReserved: 0, paperFrom: [], rmFrom: [], sheetingKg: 0, unplannedKg: 0, sheetsLoose: 0, start: inDate, slipDays: 0, waitsFor: [], issues: [],
      boxes: 0, countedBoxes: 0, fgFirst: null, fgLast: null, problem: null, actual: null,
    };
  });
  const runById = new Map(runs.map((r) => [r.id, r]));

  // Reservations: kg of one lot or batch set aside for one run.
  const reserve = (rows, stockById, stockField, isPaper) => {
    for (const a of rows) {
      const run = runById.get(first(a.run));
      const st = stockById.get(first(a[stockField]));
      const kg = num(a.kg);
      if (!run || !st || !(kg > 0)) continue;
      const check = txt(a.check);
      if (check && check !== 'OK') run.issues.push(`${st.name}: ${check.replace(/^⚠\s*/, '')}`);
      if (st.dead) continue; // a cancelled lot reserves nothing
      st.reserved += kg;
      if (run.state === 'handed') st.usedKg += kg; // already coated: no longer stock
      st.uses.push({ run: run.label, date: run.inDate, kg, done: run.state === 'handed' });
      if (isPaper) { run.paperReserved += kg; run.paperFrom.push({ name: st.name, kg, arrives: st.arrives, status: st.status }); }
      else {
        const m = run.rm.find((x) => x.key === st.material);
        if (m) m.reserved += kg;
        run.rmFrom.push({ name: st.name, material: st.materialName, kg, arrives: st.arrives, status: st.status });
      }
      if (run.state !== 'open' || run.started) continue;
      const what = `${isPaper ? 'paper lot' : 'RM batch'} ${st.name}`;
      if (!st.arrives) run.issues.push(`${st.name}: no expected date, so it is not known whether it arrives in time`);
      else if (st.arrives > run.inDate) run.waitsFor.push({ what, date: st.arrives, overdue: st.overdue });
    }
  };
  reserve(T('ppPaperAlloc'), lotById, 'lot', true);
  reserve(T('ppRmAlloc'), batchById, 'batch', false);
  for (const s of [...paperLots, ...rmBatches]) {
    s.free = s.dead || s.usedUp ? 0 : Math.max(0, s.kg - s.reserved);
    if (!s.dead && s.reserved > s.kg + 0.5) alert('warning', 'Production plan', `${s.name} is reserved for ${kgTxt(s.reserved)} kg but holds only ${kgTxt(s.kg)} kg. Reduce a reservation in the Production Plan base.`);
    if (s.overdue && s.uses.length) alert('warning', 'Production plan', `${s.name} was expected on ${s.expected} and is not marked Received. It is reserved for ${[...new Set(s.uses.map((u) => u.run))].join(', ')}. Update its date or mark it Received.`);
  }

  // When each open run can really start: not before today, and not before its reserved
  // materials arrive. Everything downstream of the run moves out by the same number of days.
  for (const run of runs) {
    if (run.state === 'incomplete') alert('warning', 'Production plan', `Coating run ${run.label} has no In Date or no base paper quantity, so nothing planned from it is counted.`);
    if (run.state !== 'open' || run.started) continue;
    let start = run.inDate;
    if (start < today) {
      start = today;
      alert('serious', 'Production plan', `Coating run ${run.label} at ${run.coater || 'the coater'} was due to start on ${run.inDate} and is still "${run.status}". It is assumed to start today, which moves its FG dates out by ${daysBetween(run.inDate, today)} day(s). Change the date or mark it Started.`);
    }
    for (const w of run.waitsFor) if (w.date > start) start = w.date;
    run.start = start;
    run.slipDays = daysBetween(run.inDate, start);
    for (const w of run.waitsFor) alert('serious', 'Production plan', `Coating run ${run.label} is planned to start on ${run.inDate}, but ${w.what} only arrives on ${w.date}${w.overdue ? ' at the earliest (its expected date has passed)' : ''}. Its FG dates are moved out by ${run.slipDays} day(s).`);
  }

  const sheeting = byNo(T('ppSheeting')).filter((s) => !isCancelled(txt(s.status)) && runById.has(first(s.run))).map((s) => {
    const run = runById.get(first(s.run));
    const sheets = num(s.sheets), sheetG = num(s.sheetG);
    const sheetedKg = num(s.sheetedKg) || (sheets * sheetG) / 1000;
    const row = {
      id: s.id, label: `SP-${s.no ?? '?'}`, run: run.id, runLabel: run.label, sheeter: txt(s.sheeter), size: txt(s.size), sheets, sheetG,
      sheetedKg, coatedKg: num(s.coatedKg) || sheetedKg, inDate: iso(s.inDate), outDate: iso(s.outDate), status: txt(s.status) || 'Planned',
      lot: txt(s.lot), check: txt(s.check), allocated: 0, unallocated: 0,
    };
    run.sheetingKg += row.coatedKg;
    return row;
  });
  const spById = new Map(sheeting.map((s) => [s.id, s]));

  // What past lots really gave, per kg of coated paper: the plan's ups per kg is set against it.
  const pastYield = new Map();
  for (const y of yieldLots) {
    if (y.suspect) continue;
    const h = pastYield.get(y.sku) || { boxes: 0, kg: 0, lots: 0 };
    h.boxes += y.boxes; h.kg += y.kg; h.lots++;
    pastYield.set(y.sku, h);
  }
  const planClaim = new Map(); // coater -> kg of its reels that belong to a run already being coated
  const conversions = [];
  for (const c of byNo(T('ppConv'))) {
    const status = txt(c.status) || 'Planned';
    const sp = spById.get(first(c.sheeting));
    if (isCancelled(status) || !sp) continue;
    const run = runById.get(sp.run);
    const code = txt(c.sku);
    const sku = skuByCode.get(norm(code)) || null;
    const sheets = num(c.sheets), boxes = num(c.boxes);
    const sheetG = num(c.sheetG) || sp.sheetG;
    const sheetKg = (sheets * sheetG) / 1000;
    // This row's share of the coated paper its sheeting plan takes, and of the base paper behind that.
    const coatedKg = sp.sheets > 0 ? (sp.coatedKg * sheets) / sp.sheets : sheetKg;
    const baseKg = run.coatedKg > 0 ? (coatedKg * run.baseKg) / run.coatedKg : coatedKg;
    const fgReady = iso(c.fgReady);
    const h = sku && pastYield.get(sku.id);
    const row = {
      id: c.id, label: `CV-${c.no ?? '?'}`, run: run.id, runLabel: run.label, sheeting: sp.id, sheetingLabel: sp.label, sku: sku?.id || null, skuCode: code,
      convertor: txt(c.convertor), size: sp.size, sheets, ups: num(c.ups) || null, sheetG, sheetKg, coatedKg, baseKg, boxes,
      upsPerKg: sheetKg > 0 ? boxes / sheetKg : null, perCoatedKg: coatedKg > 0 ? boxes / coatedKg : null, perBaseKg: baseKg > 0 ? boxes / baseKg : null,
      pastPerKg: h ? h.boxes / h.kg : null, pastLots: h?.lots || 0, boxesAtPast: h ? Math.round((coatedKg * h.boxes) / h.kg) : null,
      sheetsIn: iso(c.sheetsIn), fgReady, ready: null, status, check: txt(c.check), demandCovered: txt(c.demandCovered), counted: false, problem: null,
    };
    conversions.push(row);
    sp.allocated += sheets;
    run.boxes += boxes;
    if (run.state === 'handed') continue; // the real lot is counted from MTN_Log onwards
    const missing = run.state === 'incomplete' ? 'its coating run has no In Date or base paper'
      : !code ? 'it has no route' : !sku ? `SKU "${code}" is not in Production_ZC's Commercial SKUs`
        : !(boxes > 0) ? 'it has no sheets or no ups' : !fgReady ? 'it has no Sheets In Date or FG Ready Date' : null;
    if (missing) {
      row.problem = `Not counted: ${missing}`;
      if (run.state !== 'incomplete') alert('warning', 'Production plan', `Conversion plan ${row.label} is not counted because ${missing}. Fix it in the Production Plan base.`);
      continue;
    }
    let ready = addDays(fgReady, run.slipDays);
    if (ready < today) ready = addDays(today, P.overdueBufferDays);
    row.counted = true;
    row.ready = ready;
    run.countedBoxes += boxes;
    if (!run.fgFirst || ready < run.fgFirst) run.fgFirst = ready;
    if (!run.fgLast || ready > run.fgLast) run.fgLast = ready;
    supply.push({ stage: 'coating_plan', sku: sku.id, units: boxes, conf: 0.4, ready, facility: row.convertor || run.coater || null, ref: `${row.label} (${run.label})` });
    if (run.started && run.coater) planClaim.set(coaterKey(run.coater), (planClaim.get(coaterKey(run.coater)) || 0) + coatedKg);
  }
  for (const sp of sheeting) {
    sp.unallocated = Math.max(0, sp.sheets - sp.allocated);
    runById.get(sp.run).sheetsLoose += sp.unallocated;
  }
  for (const run of runs) run.unplannedKg = Math.max(0, run.coatedKg - run.sheetingKg);

  // "MT/26-27/126", "126" or "126, 127" typed in the plan -> the MTN_Log rows they mean.
  const mtnByNumber = (text) => {
    const tokens = String(text || '').split(/[,;&\n]|\band\b/i).map(lotKey).filter(Boolean);
    return T('mtn').filter((m) => { const a = lotKey(m.number); return a && tokens.some((b) => a === b || (/^\d+$/.test(b) && a.endsWith(`/${b}`))); });
  };
  // What a handed-over run has become so far, traced MTN -> sheeting lots -> conversion lots.
  const planActual = (mtns) => {
    const ids = new Set(mtns.map((m) => m.id));
    const sheetIds = new Set(sheetRows.filter((s) => (s.mtn || []).some((id) => ids.has(id)) || mtns.some((m) => (m.sheetingLots || []).includes(s.id))).map((s) => s.id));
    const sheetsMade = [...sheetIds].reduce((a, id) => a + flow.get(id).made, 0);
    const sheetsSent = [...sheetIds].reduce((a, id) => a + flow.get(id).sent, 0);
    const notSheeted = [...sheetIds].filter((id) => !(flow.get(id).made > 0)).length;
    let made = 0, toCome = 0, nLots = 0, openLots = 0, fgDate = null;
    const bySku = new Map();
    for (const c of T('conversion')) {
      const dr = drawsByTransfer.get(first(c.transfer));
      const l = lots.find((x) => x.id === c.id);
      if (!dr?.draws.length || !l) continue;
      const mine = dr.draws.filter((x) => sheetIds.has(x.id)).reduce((a, x) => a + x.sheets, 0);
      if (!(mine > 0)) continue;
      // A transfer can mix sheets of several MTNs: take this run's share of its output.
      const share = mine / dr.draws.reduce((a, x) => a + x.sheets, 0);
      made += l.done * share; toCome += l.remaining * share; nLots++;
      const g = bySku.get(l.sku) || { made: 0, toCome: 0 };
      g.made += l.done * share; g.toCome += l.remaining * share;
      bySku.set(l.sku, g);
      if (!l.completed) openLots++;
      const when = l.completed ? (c.actualDate || null) : l.planned;
      if (when && (!fgDate || when > fgDate)) fgDate = when;
    }
    const sheetsLeft = sheetsMade - sheetsSent > Math.max(0.5, P.sheetTolerance * sheetsMade);
    const stage = !sheetIds.size ? 'Reels on the way to the sheeter'
      : notSheeted === sheetIds.size ? 'At the sheeter, not sheeted yet'
        : !nLots ? 'Sheets at the sheeter'
          : openLots ? 'In conversion'
            : (sheetsLeft || notSheeted) ? 'Partly converted, paper left at the sheeter' : 'Converted';
    return {
      mtnNumbers: [...new Set(mtns.map((m) => String(m.number).trim()))], mtnDate: mtns.map((m) => m.date).filter(Boolean).sort()[0] || null,
      paperKg: mtns.reduce((a, m) => a + num(m.kg), 0), sheetsMade, lots: nLots, boxesMade: Math.round(made), boxesToCome: Math.round(toCome),
      bySku: [...bySku].map(([sku, g]) => ({ sku, made: Math.round(g.made), toCome: Math.round(g.toCome) })),
      stage, fgDate, finished: stage === 'Converted',
    };
  };
  for (const run of runs) {
    const mine = conversions.filter((c) => c.run === run.id);
    run.planned = [...new Set(mine.map((c) => c.sku))].map((sku) => ({ sku, boxes: mine.filter((c) => c.sku === sku).reduce((a, c) => a + c.boxes, 0) }));
    run.fgPlanned = mine.map((c) => c.fgReady).filter(Boolean).sort().pop() || null;
    if (run.state === 'handed') {
      if (!run.mtn) {
        run.problem = 'Completed with no MTN number';
        alert('warning', 'Production plan', `Coating run ${run.label} is Completed but has no MTN number, so it can't be compared with what was actually made.`);
      } else {
        const mtns = mtnByNumber(run.mtn);
        if (mtns.length) run.actual = planActual(mtns);
        else {
          run.problem = 'MTN number not found in MTN_Log';
          alert('serious', 'Production plan', `Coating run ${run.label} has MTN number "${run.mtn}", which is not in MTN_Log. Its boxes have stopped counting as plan, but no real lot was found for it. Check the number.`);
        }
      }
    } else if (run.state === 'open' && run.started && daysBetween(run.outDate || run.inDate, today) > P.planMtnGraceDays) {
      run.problem = 'Started, no MTN number yet';
      alert('warning', 'Production plan', `Coating run ${run.label} is "Started", its Out Date (${run.outDate || run.inDate}) has passed and it has no MTN number. Once its reels leave the coater, enter the MTN number: until then it is counted as plan, and its paper may be counted a second time at the sheeter.`);
    }
  }

  // What each run that has not started still needs: first from free stock that fits, the
  // rest to buy, with the date to order by.
  const needs = [];
  const freeLeft = new Map([...paperLots, ...rmBatches].map((s) => [s.id, s.free]));
  const addNeed = (run, kind, material, fits, needKg, reserved, lead) => {
    const short = needKg - reserved;
    if (!(short > 0.5)) return;
    let cover = 0;
    const from = [];
    for (const s of fits.sort((a, b) => String(a.arrives || '9').localeCompare(String(b.arrives || '9')))) {
      const take = Math.min(short - cover, freeLeft.get(s.id));
      if (!(take > 0.05)) continue;
      freeLeft.set(s.id, freeLeft.get(s.id) - take);
      cover += take;
      from.push({ name: s.name, kg: take, arrives: s.arrives });
    }
    const buy = short - cover > 0.5 ? short - cover : 0;
    const orderBy = addDays(run.inDate, -lead);
    needs.push({ kind, material, run: run.label, coater: run.coater, neededBy: run.inDate, need: needKg, reserved, short, canReserve: cover, from, buy, orderBy: buy ? orderBy : null, late: buy > 0 && orderBy < today });
    if (buy) alert(orderBy < today ? 'serious' : 'warning', 'Production plan', `Coating run ${run.label} (${run.inDate}) needs ${kgTxt(buy)} kg more ${material} than is in stock or on order. Order by ${orderBy}${orderBy < today ? ', which has passed' : ''} (${lead} days to arrive).`);
  };
  for (const run of runs.filter((r) => r.state === 'open' && !r.started).sort((a, b) => (a.inDate < b.inDate ? -1 : 1))) {
    addNeed(run, 'paper', `${run.paperType || 'paper (type not set)'}, ${run.deckle || '?'} mm`,
      paperLots.filter((l) => !l.dead && l.type === run.paperType && l.deckle === run.deckle), run.baseKg, run.paperReserved, P.paperLeadDays);
    for (const m of run.rm) addNeed(run, 'rm', m.name, rmBatches.filter((b) => !b.dead && !b.usedUp && b.material === m.key), m.need, m.reserved, P.rmLeadDays);
  }

  // Material calendar: for each paper (type and deckle) and each RM, what arrives and what
  // the coating plan takes, in date order, with the balance after each step. Runs already
  // handed over are left out, and so is the stock that was reserved for them.
  const groups = new Map();
  const group = (key, name, kind) => { if (!groups.has(key)) groups.set(key, { key, kind, name, events: [] }); return groups.get(key); };
  const paperName = (type, deckle) => `${type || 'Paper (type not set)'}, ${deckle || '?'} mm`;
  for (const l of paperLots) if (!l.dead && l.kg - l.usedKg > 0.05) group(`paper|${l.type}|${l.deckle}`, paperName(l.type, l.deckle), 'paper').events.push({ date: l.arrives, in: l.kg - l.usedKg, out: 0, text: `Lot ${l.name}`, note: l.onHand ? 'received' : l.overdue ? `expected ${l.expected}, not received` : l.status.toLowerCase() });
  for (const b of rmBatches) if (!b.dead && b.material && (b.usedUp ? b.reserved : b.kg) - b.usedKg > 0.05) group(`rm|${b.material}`, MATERIALS.find((m) => m.key === b.material).name, 'rm').events.push({ date: b.arrives, in: (b.usedUp ? b.reserved : b.kg) - b.usedKg, out: 0, text: `Batch ${b.name}`, note: b.onHand ? b.status.toLowerCase() : b.overdue ? `expected ${b.expected}, not received` : b.status.toLowerCase() });
  for (const r of runs) {
    if (!r.inDate || r.state === 'handed') continue;
    const what = `${r.label} coating${r.coater ? ` at ${r.coater}` : ''}`;
    if (r.baseKg > 0) group(`paper|${r.paperType}|${r.deckle}`, paperName(r.paperType, r.deckle), 'paper').events.push({ date: r.inDate, in: 0, out: r.baseKg, text: what, note: r.status.toLowerCase() });
    for (const m of r.rm) if (m.need > 0.05) group(`rm|${m.key}`, m.name, 'rm').events.push({ date: r.inDate, in: 0, out: m.need, text: what, note: r.status.toLowerCase() });
  }
  const ledger = [...groups.values()].map((g) => {
    g.events.sort((a, b) => String(a.date || '9').localeCompare(String(b.date || '9')) || b.in - a.in);
    let bal = 0;
    g.short = null;
    for (const e of g.events) {
      if (!e.date) { e.balance = null; continue; } // an arrival with no date can't be placed
      bal += e.in - e.out;
      e.balance = bal;
      if (bal < -0.5 && !g.short) g.short = { date: e.date, kg: -bal };
    }
    g.end = bal;
    return g;
  }).sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'paper' ? -1 : 1));

  const routes = T('ppRoutes').filter((r) => txt(r.sku) && num(r.ups) > 0).map((r) => {
    const g = num(r.sheetG), ups = num(r.ups), waste = num(r.wastage);
    return {
      sku: skuByCode.get(norm(txt(r.sku)))?.id || null, skuCode: txt(r.sku), size: txt(r.size), convertor: txt(r.convertor), ups, wastage: waste,
      leadDays: r.leadDays ?? null, active: !!r.active, sheetG: g, upsPerKg: g > 0 ? (ups * (1 - waste) * 1000) / g : null,
    };
  });

  // Planned supply comes from the Production Plan once it holds a coating run. Until then
  // (or if the base can't be read) the older Forward Projection coating plan stands in for it.
  const usePlanBase = !planUnreadable && runs.length > 0;
  if (planUnreadable) alert('warning', 'Production plan', 'The Production Plan base could not be read, so the production plan is not counted and the Forward Projection coating plan is used instead. Give the dashboard\'s Airtable token read access to the Production Plan base.');
  const plan = {
    runs, sheeting, conversions, paperLots, rmBatches, needs, ledger, routes,
    pastYield: [...pastYield].map(([sku, h]) => ({ sku, perKg: h.boxes / h.kg, lots: h.lots })),
  };

  // ---------- coated reels still at the coater ----------
  const reelGroups = new Map();
  let invalidStatus = { n: 0, kg: 0 };
  const held = new Map();
  for (const r of T('coating')) {
    const kg = num(r.kg);
    const st = String(r.dispatchStatus || '').trim();
    const hasMtn = (r.mtn || []).length > 0;
    if (r.pass2 && r.pass2 < '2020') alert('warning', 'Coating', `Reel ${r.reel} has Second Pass date ${r.pass2} — looks like a typo.`);
    if (st === 'Dispatch Status') { invalidStatus.n++; invalidStatus.kg += kg; }
    if (st === 'Held') { const h = held.get(r.facility) || { n: 0, kg: 0 }; h.n++; h.kg += kg; held.set(r.facility, h); continue; }
    if (hasMtn || st === 'Dispatched') continue;
    const key = `${r.facility}|${r.pass2 ? 'done' : 'pending'}`;
    const g = reelGroups.get(key) || { coater: r.facility, pass2: !!r.pass2, n: 0, kg: 0 };
    g.n++; g.kg += kg;
    reelGroups.set(key, g);
  }
  if (invalidStatus.n) alert('warning', 'Coating', `${invalidStatus.n} reels (${fmt(invalidStatus.kg)} kg) have Dispatch Status set to the value "Dispatch Status". They are on an MTN, so they are treated as dispatched — set the status to Dispatched.`);
  for (const [c, h] of held) alert('info', 'Coating', `${h.n} reels (${fmt(h.kg)} kg) at ${c} are Held and excluded from supply.`);
  // Reels of a run whose coating has started are already counted through its conversion plans.
  for (const g of [...reelGroups.values()].sort((a, b) => b.pass2 - a.pass2)) {
    const take = Math.min(g.kg, planClaim.get(coaterKey(g.coater)) || 0);
    if (take > 0) { g.kg -= take; g.planKg = take; planClaim.set(coaterKey(g.coater), planClaim.get(coaterKey(g.coater)) - take); }
  }
  const reels = [];
  for (const g of reelGroups.values()) {
    const coater = resolveFac(g.coater);
    const atCoater = g.pass2 ? today : addDays(today, P.secondPassPendingDays);
    const atSheeter = addDays(atCoater, transitInto(defSheeter));
    const sheeted = addDays(atSheeter, sheetingDays(defSheeter, g.kg / 1000));
    const ready = addDays(sheeted, sheetsToFG);
    const kg = g.kg * (1 - sheetWaste(defSheeter));
    reels.push({ ...g, ready, kgNet: kg });
    if (g.kg <= 0.5) continue;
    pool.push({ stage: 'reels_coater', kg, size: null, conf: g.pass2 ? 0.6 : 0.5, ready, facility: coater?.name || g.coater, ref: `${g.n} reels${g.pass2 ? '' : ', 2nd pass pending'}${g.planKg ? `, less ${fmt(g.planKg)} kg for coating runs already started` : ''}` });
  }

  // ---------- coating plan (Forward Projection) ----------
  for (const key of usePlanBase ? [] : ['planITapes', 'planDelkart', 'planDM']) {
    const coaterName = TABLES[key].coater;
    const coater = resolveFac(coaterName);
    let stale = 0;
    for (const d of T(key)) {
      if (!/second/i.test(d.layer || '') || d.actual != null || !(num(d.planned) > 0) || !d.date) continue;
      if (d.date < today) { stale++; continue; }
      const mt = num(d.planned);
      const kg = mt * 1000 * (1 - (coater?.wastage ?? 0.01)) * (1 - sheetWaste(defSheeter));
      const sheeted = addDays(addDays(d.date, transitInto(defSheeter)), sheetingDays(defSheeter, mt));
      pool.push({ stage: 'coating_plan', kg, size: null, conf: 0.4, ready: addDays(sheeted, sheetsToFG), facility: coaterName, ref: `L2 plan ${d.date}` });
    }
    if (stale) alert('warning', 'Coating plan', `${stale} planned Second Layer day(s) at ${coaterName} are in the past with no actual output — enter actuals in Forward Projection or the plan is ignored.`);
  }

  // ---------- demand ----------
  const demand = [];
  const history = [];
  const poMonth = new Map();
  const poDone = new Map(); // boxes already dispatched against POs, by SKU and month
  for (const r of T('pos')) {
    const sku = first(r.sku);
    if (!skuById.has(sku) || !r.po) continue;
    const qty = num(r.qty);
    const dispatched = r.status === 'Dispatched';
    const ledger = poShipped.get(`${lotKey(r.po)}|${sku}`) || 0;
    const done = dispatched ? qty : Math.min(qty, Math.max(num(r.dispatchedQty), ledger));
    const month = (r.requiredDate || r.poDate || today).slice(0, 7);
    poMonth.set(`${sku}|${month}`, (poMonth.get(`${sku}|${month}`) || 0) + qty);
    if (done > 0) poDone.set(`${sku}|${month}`, (poDone.get(`${sku}|${month}`) || 0) + done);
    if (dispatched) {
      if (!r.dispatchDate) alert('warning', 'Dispatch', `PO ${r.po} (${skuById.get(sku).name}) is marked Dispatched but has no dispatch date.`);
      if (!(r.allocations || []).length) alert('warning', 'Dispatch', `PO ${r.po} (${skuById.get(sku).name}, ${fmt(qty)}) is Dispatched with no lot allocation — FG used is untraceable.`);
      history.push({ po: r.po, sku, qty, poDate: r.poDate, dispatchDate: r.dispatchDate, city: r.city, days: r.poDate && r.dispatchDate ? daysBetween(r.poDate, r.dispatchDate) : null });
      continue;
    }
    const remaining = qty - done;
    if (remaining <= 0) continue;
    const date = r.requiredDate || addDays(r.poDate || today, P.poLeadDays);
    demand.push({ type: 'po', po: r.po, sku, qty: remaining, ordered: qty, date, month, assumedDate: !r.requiredDate, city: r.city || null, poDate: r.poDate || null, overdue: date < today });
  }
  const thisMonth = today.slice(0, 7);
  const fcGroups = new Map();
  for (const f of T('forecast')) {
    const sku = first(f.sku);
    if (!skuById.has(sku) || !f.month || !(num(f.qty) > 0)) continue;
    const month = f.month.slice(0, 7);
    if (month < thisMonth) continue;
    const k = `${sku}|${month}`;
    const g = fcGroups.get(k) || { sku, month, Committed: 0, Likely: 0, Upside: 0 };
    g[f.confidence || 'Likely'] = (g[f.confidence || 'Likely'] || 0) + num(f.qty);
    fcGroups.set(k, g);
  }
  const forecastGrid = [];
  for (const g of fcGroups.values()) {
    const gross = (g.Committed || 0) + (g.Likely || 0) + (g.Upside || 0);
    const onPo = Math.min(gross, poMonth.get(`${g.sku}|${g.month}`) || 0);
    forecastGrid.push({ sku: g.sku, month: g.month, gross, onPo, open: gross - onPo, dispatched: poDone.get(`${g.sku}|${g.month}`) || 0, byConfidence: { Committed: g.Committed || 0, Likely: g.Likely || 0, Upside: g.Upside || 0 } });
    let covered = poMonth.get(`${g.sku}|${g.month}`) || 0; // POs consume forecast, committed first
    for (const c of ['Committed', 'Likely', 'Upside']) {
      const net = Math.max(0, g[c] - covered);
      covered = Math.max(0, covered - g[c]);
      if (net > 0) demand.push({ type: 'forecast', sku: g.sku, month: g.month, confidence: c, qty: net, gross: g[c] });
    }
  }

  // Unassigned paper whose sheet size no SKU lists can't be promised to anyone.
  const allSizes = new Set(skus.flatMap((s) => s.sizes));
  const orphan = new Map();
  for (const it of pool) if (it.size && allSizes.size && !allSizes.has(it.size)) orphan.set(it.size, (orphan.get(it.size) || 0) + it.kg);
  for (const [size, kg] of orphan) alert('warning', 'Masters', `${fmt(kg)} kg of ${size} sheets/reels match no SKU's "Compatible Sheet Sizes" — add the size to the SKU it is meant for, or it can't be promised.`);

  for (const n of unknownFac) alert('warning', 'Masters', `"${n}" is used in the logs but is not in Facilities — add it, or add it under "Other Names Used".`);

  alerts.sort((a, b) => SEV[a.severity] - SEV[b.severity]);
  return {
    version: 1, generatedAt, today, params: P,
    facilities: facilities.map(({ id, name, type, city, wastage, leadDays, transitIn }) => ({ id, name, type, city, wastage, leadDays, transitIn })),
    skus, supply, pool, demand, forecastGrid, yieldLots, lots, sheetLots, reels, fgStock, history, alerts,
    plan, planSource: usePlanBase ? 'plan' : 'forward', planStatus: planUnreadable ? 'unreadable' : runs.length ? 'ok' : 'empty',
  };
}
