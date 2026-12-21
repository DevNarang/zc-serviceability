// Synthetic data only — no real business data in the repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../scripts/model.mjs';
import { computeBoard, computePlan, promise, weekStarts, spreadMonth, forecastCover } from '../site/engine.js';
import { encrypt } from '../scripts/build.mjs';

const TODAY = '2026-03-04'; // a Wednesday
const raw = {
  skus: [{ id: 'skuA', code: 'A', type: 'Box A', ups: 4, sizes: '1000x500', safety: 100 }],
  fgSkuMaster: [{ id: 'legA', name: 'Old Box A' }],
  facilities: [
    { id: 'wh', name: 'Warehouse', type: 'Warehouse' },
    { id: 'cv', name: 'Conv One', type: 'Convertor', aliases: 'Conv 1', wastage: 0, leadDays: 5, transitIn: 1 },
    { id: 'sh', name: 'Sheeter One', type: 'Sheeter', wastage: 0, sheetDays0: 2, sheetDays5: 3, sheetDays15: 4 },
  ],
  movements: [
    { id: 'm1', num: 1, date: '2026-03-01', facility: ['wh'], sku: ['skuA'], type: 'Opening Balance', qty: 1000 },
    { id: 'm2', num: 2, date: '2026-03-02', facility: ['cv'], sku: ['skuA'], type: 'Produced', qty: 300, lot: 'L1/A' },
    { id: 'm3', num: 3, date: '2026-03-03', facility: ['cv'], sku: ['skuA'], type: 'Transfer', qty: 200, transferTo: ['wh'] },
  ],
  counts: [{ id: 'c1', date: '2026-03-03', facility: ['wh'], sku: ['skuA'], qty: 1100 }],
  forecast: [],
  pos: [
    { id: 'p1', po: 'PO-1', sku: ['skuA'], qty: 1500, poDate: '2026-03-01', requiredDate: '2026-03-20', status: 'In progress' },
    { id: 'p2', po: 'PO-0', sku: ['skuA'], qty: 50, poDate: '2026-02-01', dispatchDate: '2026-02-03', status: 'Dispatched', allocations: ['a1'] },
  ],
  allocations: [],
  conversion: [{ id: 'k1', code: 'L1/A', transfer: ['t1'], status: 'Not Completed', convertor: ['Conv 1'], sheets: [250], ups: 4, received: ['2026-03-01'], expectedDate: '2026-03-10', sku: ['skuA'] }],
  transfers: [{ id: 't1', code: 'L1', sheets: 250, convertor: 'Conv 1', date: '2026-03-01' }],
  sheeting: [], mtn: [], coating: [], planITapes: [], planDelkart: [], planDM: [],
};

test('ledger balances, transfers and lot remaining', () => {
  const m = buildModel(raw, { today: TODAY });
  const wh = m.supply.find((s) => s.stage === 'fg_wh');
  const cv = m.supply.find((s) => s.stage === 'fg_conv');
  assert.equal(wh.units, 1200); // 1000 opening + 200 transferred in
  assert.equal(cv.units, 100); // 300 produced - 200 sent
  const lot = m.supply.find((s) => s.stage === 'conversion');
  assert.equal(lot.units, 700); // 250 sheets x 4 ups - 300 already produced
  assert.equal(lot.ready, '2026-03-10');
  assert.ok(!m.alerts.some((a) => a.area === 'Stock count' || a.area === 'Traceability')); // checks removed from the page
});

test('board nets open POs and ATP protects later commitments', () => {
  const m = buildModel(raw, { today: TODAY });
  const b = computeBoard(m, { minConf: 0.9, includeForecast: false, forecastConfidences: [], usePool: false });
  const row = b.rows[0];
  // Week 0: 1200 + 100 = 1300 on hand. Week 1 (9 Mar): +700. PO 1500 due 20 Mar (week 2).
  assert.equal(row.projected[0], 1300);
  assert.equal(row.projected[2], 500);
  assert.equal(row.atp[0], 500); // only 500 can be promised now without hurting PO-1
});

test('promise answers yes / partial with earliest date', () => {
  const m = buildModel(raw, { today: TODAY });
  const o = { minConf: 0.9, includeForecast: false, forecastConfidences: [], usePool: false };
  assert.equal(promise(m, o, { sku: 'skuA', qty: 400, date: '2026-03-05' }).status, 'yes');
  const p = promise(m, o, { sku: 'skuA', qty: 800, date: '2026-03-05' });
  assert.equal(p.status, 'partial');
  assert.equal(p.byDate, 500);
  assert.equal(p.earliest, null); // 800 never free within supply on hand
});

test('forecast is netted by POs in the same month and spread over remaining weeks', () => {
  const r2 = { ...raw, forecast: [{ id: 'f1', month: '2026-03-01', sku: ['skuA'], qty: 2000, confidence: 'Committed' }] };
  const m = buildModel(r2, { today: TODAY });
  const f = m.demand.find((d) => d.type === 'forecast');
  assert.equal(f.qty, 500); // 2000 - 1500 on PO this month
  assert.deepEqual(m.forecastGrid.map(({ gross, onPo, open }) => ({ gross, onPo, open })), [{ gross: 2000, onPo: 1500, open: 500 }]);
  const full = buildModel({ ...raw, forecast: [{ id: 'f2', month: '2026-03-01', sku: ['skuA'], qty: 1000, confidence: 'Committed' }] }, { today: TODAY });
  assert.equal(full.forecastGrid[0].open, 0); // fully on PO: no demand line, but still in the grid
  assert.ok(!full.demand.some((d) => d.type === 'forecast'));
  // Cover: 2,000 boxes forecast for March, supply on hand + in conversion = 2,000.
  const firm = { minConf: 0.9 };
  const cov = forecastCover(m, firm).cells.get('skuA|2026-03');
  assert.equal(cov.need, 2000);
  assert.equal(Math.round(cov.covered), 2000);
  assert.equal(Math.round(cov.short), 0);
  const big = buildModel({ ...raw, forecast: [{ id: 'f3', month: '2026-03-01', sku: ['skuA'], qty: 2600, confidence: 'Likely' }] }, { today: TODAY });
  assert.equal(Math.round(forecastCover(big, firm).cells.get('skuA|2026-03').short), 600);
  // Fewer forecast boxes than POs: the open POs are what has to be served.
  assert.equal(forecastCover(full, firm).cells.get('skuA|2026-03').need, 1500);
  const parts = spreadMonth('2026-03', TODAY, weekStarts(TODAY, 12));
  assert.ok(Math.abs(parts.reduce((a, p) => a + p.share, 0) - 1) < 1e-9);
});

test('encryption round-trips with WebCrypto', async () => {
  const { webcrypto: crypto } = await import('node:crypto');
  const enc = await encrypt('{"ok":true}', 'pass', 1000);
  const ub = (s) => Uint8Array.from(Buffer.from(s, 'base64'));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode('pass'), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: ub(enc.salt), iterations: enc.iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub(enc.iv) }, key, ub(enc.ct));
  assert.equal(new TextDecoder().decode(pt), '{"ok":true}');
});

test('sheet stock comes from Sheeting_Log minus Convertor_Transfers, with MTN weight for unsheeted lots', () => {
  const r3 = {
    ...raw,
    sheeting: [
      { id: 's1', lot: 'M1 - X/1000x500', status: 'Sheeted ', sheetsActual: 1000, outActual: '2026-03-01', allocatedSku: ['legA'], mtn: ['n1'] },
      { id: 's2', lot: 'M2 - X/1000x500', status: 'Sheeted ', sheetsActual: 600, outActual: '2026-03-01', allocatedSku: ['legA'], mtn: ['n1'] },
      { id: 's3', lot: 'M3 - X/1000x500', status: 'Not Sheeted', inward: '2026-03-03', mtn: ['n2'] },
    ],
    mtn: [
      { id: 'n1', name: 'M1 - X/1000', number: 'M1', date: '2026-02-20', kg: 300, sheetingLots: ['s1', 's2'] },
      { id: 'n2', name: 'M3 - X/1000', number: 'M3', date: '2026-03-02', kg: 157.5, sheetingLots: ['s3'] },
      { id: 'n3', name: 'M4 - X/1000', number: 'M4', date: '2026-03-03', kg: 100, sheetingLots: [] },
    ],
    transfers: [
      { id: 't1', code: 'L1', lots: ['s1'], sheets: 250, convertor: 'Conv 1', date: '2026-03-01' },
      { id: 't2', code: 'L2', lots: ['s1', 's2'], sheets: 1300, convertor: 'Conv 1', date: '2026-03-02' }, // shared by two lots
    ],
  };
  const m = buildModel(r3, { today: TODAY });
  const by = Object.fromEntries(m.sheetLots.map((l) => [l.lot.slice(0, 2), l]));
  assert.equal(by.M1.remaining + by.M2.remaining, 50); // 1600 made - 1550 sent, never negative
  assert.ok(by.M1.remaining >= 0 && by.M2.remaining >= 0);
  assert.equal(Math.round(by.M3.expected), 1000); // 157.5 kg / (1000 x 500 x 315 gsm = 0.1575 kg per sheet)
  assert.ok(by.M3.expectedFromMtn);
  assert.equal(m.supply.filter((s) => s.stage === 'sheets').reduce((a, s) => a + s.units, 0), 50 * 4 * 0.97);
  assert.ok(m.pool.some((x) => x.stage === 'reels_sheeter' && /M4/.test(x.ref))); // MTN with no sheeting row
  assert.ok(!m.alerts.some((a) => /more than its linked/.test(a.message)));
});

test('boxes per kg traces a completed lot back to its MTN reel weight', () => {
  const r4 = {
    ...raw,
    sheeting: [
      { id: 's1', lot: 'M1 - X/1000x500', status: 'Sheeted ', sheetsActual: 1000, gsm: 315, mtn: ['n1'] },
      { id: 's2', lot: 'M1 - X/1000x500', status: 'Sheeted ', sheetsActual: 600, gsm: 315, mtn: ['n1'] },
    ],
    mtn: [{ id: 'n1', name: 'M1', number: 'M1', date: '2026-02-20', kg: 300, sheetingLots: ['s1', 's2'] }],
    transfers: [{ id: 't1', code: 'L1', lots: ['s1'], sheets: 250, convertor: 'Conv 1', date: '2026-03-01' }],
    conversion: [
      { id: 'k1', code: 'L1/A', transfer: ['t1'], status: 'Completed ', convertor: ['Conv 1'], sheets: [250], ups: 4, sku: ['skuA'], actualUnits: 900, actualDate: '2026-03-05' },
    ],
    pos: [{ id: 'p9', po: 'PO-9', sku: ['skuA'], qty: 900, poDate: '2026-03-01', dispatchDate: '2026-03-06', status: 'Dispatched', allocations: ['a9'] }],
    allocations: [{ id: 'a9', po: ['p9'], lot: ['k1'], qty: 900 }],
  };
  const y = buildModel(r4, { today: TODAY }).yieldLots[0];
  assert.equal(y.kg, 250 * (300 / 1600)); // 300 kg over 1,600 sheets of the same size
  assert.ok(Math.abs(y.perKg - 900 / 46.875) < 1e-9);
  assert.ok(Math.abs(y.best - 4 / 0.1575) < 1e-9); // 1000 x 500 mm at 315 gsm = 0.1575 kg a sheet
  assert.equal(y.suspect, false);
  assert.deepEqual(y.pos, [{ po: 'PO-9', qty: 900 }]);
});

// ---------- production plan ----------
const planSkus = [{ id: 'ps1', code: 'A', boxesPerMt: 1000 }];
const batch = (over) => ({ id: 'b1', no: 1, sku: ['ps1'], boxes: 2000, paperMt: 2, coater: 'Coater One', convertor: 'Conv One', coatingDate: '2026-03-10', fgReady: '2026-03-29T00:00:00.000Z', status: 'Planned', ...over });
const forwardPlan = [{ id: 'fp1', date: '2026-03-12', layer: 'Second Layer', planned: 5 }];
const planOf = (m) => m.supply.filter((s) => s.stage === 'coating_plan');

test('a planned batch counts as supply and replaces the Forward Projection coating plan', () => {
  const empty = buildModel({ ...raw, planSkus, prodPlan: [], planITapes: forwardPlan }, { today: TODAY });
  assert.equal(empty.planStatus, 'empty');
  assert.equal(empty.planSource, 'forward');
  assert.ok(empty.pool.some((x) => x.stage === 'coating_plan')); // old coating plan still stands in
  const m = buildModel({ ...raw, planSkus, prodPlan: [batch()], planITapes: forwardPlan }, { today: TODAY });
  assert.equal(m.planSource, 'plan');
  assert.deepEqual(planOf(m).map(({ sku, units, ready, conf, ref }) => ({ sku, units, ready, conf, ref })), [{ sku: 'skuA', units: 2000, ready: '2026-03-29', conf: 0.4, ref: 'PP-1' }]);
  assert.ok(!m.pool.some((x) => x.stage === 'coating_plan')); // not counted twice
  assert.equal(m.skus[0].boxesPerMt, 1000);
  // Counted only in the full-pipeline view.
  const at = (minConf) => computeBoard(m, { minConf, includeForecast: false, forecastConfidences: [], usePool: false }).rows[0].projected[11];
  assert.equal(at(0.4) - at(0.7), 2000);
  const cancelled = buildModel({ ...raw, planSkus, prodPlan: [batch({ status: 'Cancelled' })] }, { today: TODAY });
  assert.equal(cancelled.plan.length, 0);
  const noQty = buildModel({ ...raw, planSkus, prodPlan: [batch({ boxes: null, paperMt: null })] }, { today: TODAY });
  assert.equal(noQty.plan[0].state, 'incomplete');
  assert.equal(planOf(noQty).length, 0);
});

test('an unreadable Production Plan base does not stop the build', () => {
  const m = buildModel({ ...raw, planITapes: forwardPlan, _unavailable: ['planSkus', 'prodPlan'] }, { today: TODAY });
  assert.equal(m.planStatus, 'unreadable');
  assert.equal(m.planSource, 'forward');
  assert.ok(m.alerts.some((a) => a.area === 'Production plan' && /could not be read/.test(a.message)));
  assert.ok(m.pool.some((x) => x.stage === 'coating_plan'));
});

test('a batch that missed its coating date slips; a started batch claims its reels at the coater', () => {
  const late = buildModel({ ...raw, planSkus, prodPlan: [batch({ coatingDate: '2026-02-20', fgReady: '2026-03-11T00:00:00.000Z' })] }, { today: TODAY });
  assert.equal(late.plan[0].slippedDays, 12);
  assert.equal(planOf(late)[0].ready, '2026-03-23'); // starts today, same 19-day lead
  assert.ok(late.alerts.some((a) => a.severity === 'serious' && /PP-1/.test(a.message)));
  const coating = [{ id: 'r1', reel: 'R1', facility: 'Coater One', pass2: '2026-03-01', kg: 3000, mtn: [] }];
  const idle = buildModel({ ...raw, planSkus, prodPlan: [batch()], coating }, { today: TODAY });
  assert.equal(Math.round(idle.pool.find((x) => x.stage === 'reels_coater').kg), 2940); // 3,000 kg less 2% sheeter wastage
  const started = buildModel({ ...raw, planSkus, prodPlan: [batch({ status: 'Started', coatingDate: '2026-03-02' })], coating }, { today: TODAY });
  assert.equal(Math.round(started.pool.find((x) => x.stage === 'reels_coater').kg), 980); // 2 MT of it is the batch
  assert.equal(planOf(started)[0].units, 2000);
});

test('an MTN number hands the batch over to the real lot, with plan vs actual', () => {
  const real = {
    sheeting: [
      { id: 's1', lot: 'M1 - X/1000x500', status: 'Sheeted ', sheetsActual: 1000, gsm: 315, mtn: ['n1'] },
      { id: 's2', lot: 'M1 - X/1000x500', status: 'Sheeted ', sheetsActual: 600, gsm: 315, mtn: ['n1'] },
    ],
    mtn: [{ id: 'n1', name: 'MT/26/7 - X/1000', number: 'MT/26/7', date: '2026-02-20', kg: 300, sheetingLots: ['s1', 's2'] }],
    transfers: [{ id: 't1', code: 'L1', lots: ['s1'], sheets: 250, convertor: 'Conv 1', date: '2026-03-01' }],
    conversion: [{ id: 'k1', code: 'L1/A', transfer: ['t1'], status: 'Completed ', convertor: ['Conv 1'], sheets: [250], ups: 4, sku: ['skuA'], actualUnits: 900, actualDate: '2026-03-05' }],
  };
  for (const typed of ['MT/26/7', 'mt/26/7 ', '7']) {
    const m = buildModel({ ...raw, ...real, planSkus, prodPlan: [batch({ status: 'Started', mtn: typed })] }, { today: TODAY });
    assert.equal(planOf(m).length, 0); // the real lot is counted instead
    const row = m.plan[0];
    assert.equal(row.state, 'handed');
    assert.deepEqual({ ...row.actual }, { mtnNumbers: ['MT/26/7'], mtnDate: '2026-02-20', paperKg: 300, sheetsMade: 1600, lots: 1, boxesMade: 900, boxesToCome: 0, stage: 'Partly converted, paper left at the sheeter', fgDate: '2026-03-05', finished: false });
  }
  const wrong = buildModel({ ...raw, ...real, planSkus, prodPlan: [batch({ mtn: 'MT/26/99' })] }, { today: TODAY });
  assert.equal(wrong.plan[0].actual, null);
  assert.ok(wrong.alerts.some((a) => a.severity === 'serious' && /not in MTN_Log/.test(a.message)));
});

test('plan vs demand: boxes still to plan, by month, back-scheduled', () => {
  const forecast = [{ id: 'f1', month: '2026-04-01', sku: ['skuA'], qty: 3000, confidence: 'Committed' }];
  const o = { includeForecast: true, forecastConfidences: ['Committed', 'Likely'] };
  // No plan: 500 left after PO-1, then April takes 3,000. Safety stock is 100.
  const bare = computePlan(buildModel({ ...raw, forecast, planSkus, prodPlan: [] }, { today: TODAY }), o).rows[0];
  assert.equal(Math.round(bare.toPlanTotal), 2600);
  assert.deepEqual(bare.suggestions.map((s) => ({ month: s.month, boxes: Math.round(s.boxes), neededBy: s.neededBy, startBy: s.startBy, late: s.late, mt: +s.paperMt.toFixed(2) })),
    [{ month: '2026-04', boxes: 2600, neededBy: '2026-03-30', startBy: '2026-03-11', late: false, mt: 2.6 }]);
  // With 2,000 planned for 29 Mar the gap shrinks to 600 and moves to late April.
  const planned = computePlan(buildModel({ ...raw, forecast, planSkus, prodPlan: [batch()] }, { today: TODAY }), o).rows[0];
  assert.equal(planned.plannedTotal, 2000);
  assert.equal(Math.round(planned.toPlanTotal), 600);
  assert.equal(planned.suggestions[0].neededBy, '2026-04-20');
  assert.equal(Math.round(planned.withPlan[3] - planned.without[3]), 2000);
  assert.equal(planned.statusWithout[8], 'short');
  // Ignoring forecast, the open PO is covered and nothing needs planning.
  assert.equal(computePlan(buildModel({ ...raw, forecast, planSkus, prodPlan: [] }, { today: TODAY }), { includeForecast: false, forecastConfidences: [] }).rows[0].toPlanTotal, 0);
});
