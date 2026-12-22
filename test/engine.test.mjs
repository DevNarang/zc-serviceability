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
// One coating run of 2,000 kg base paper (2,100 kg coated), one sheeting plan of 600 sheets,
// and 500 of those sheets given to a convertor for 2,000 boxes.
const planSkus = [{ id: 'ps1', code: 'A', boxesPerMt: 1000 }];
const chain = ({ run = {}, conv = {}, lots, paperAlloc, rmAlloc } = {}) => ({
  planSkus,
  ppRuns: [{ id: 'r1', no: 1, coater: 'Coater One', inDate: '2026-03-10', outDate: '2026-03-12', paperType: 'Kraft', deckle: '1000', treatment: 'T1', baseKg: 2000, coatedKg: 2100, rm1Need: 40, rm2Need: 40, rm3Need: 20, status: 'Planned', ...run }],
  ppSheeting: [{ id: 'sp1', no: 1, run: ['r1'], sheeter: 'Sheeter One', size: '1000 x 500', sheets: 600, sheetG: 157.5, sheetedKg: 94.5, coatedKg: 94.5, inDate: '2026-03-14', outDate: '2026-03-16', status: 'Planned' }],
  ppConv: [{ id: 'cv1', no: 1, sheeting: ['sp1'], sku: 'A', convertor: 'Conv One', sheets: 500, ups: 4, sheetG: 157.5, boxes: 2000, sheetsIn: '2026-03-18', fgReady: '2026-03-29T00:00:00.000Z', status: 'Planned', ...conv }],
  ppPaper: lots ?? [{ id: 'l1', lot: 'LOT-1', typeName: 'Kraft', deckle: '1000', kg: 2500, expected: '2026-03-06', status: 'Ordered' }],
  ppRm: [
    { id: 'b1', batch: 'B-1', material: 'Pass I RM (1) - Alginate', kg: 50, received: '2026-03-01', status: 'Received' },
    { id: 'b2', batch: 'B-2', material: 'Pass I RM (2) - Glycerol', kg: 50, received: '2026-03-01', status: 'Received' },
    { id: 'b3', batch: 'B-3', material: 'Pass II RM', kg: 50, received: '2026-03-01', status: 'Received' },
  ],
  ppPaperAlloc: paperAlloc ?? [{ id: 'pa1', run: ['r1'], lot: ['l1'], kg: 2000, check: 'OK' }],
  ppRmAlloc: rmAlloc ?? [
    { id: 'ra1', run: ['r1'], batch: ['b1'], kg: 40, check: 'OK' }, { id: 'ra2', run: ['r1'], batch: ['b2'], kg: 40, check: 'OK' }, { id: 'ra3', run: ['r1'], batch: ['b3'], kg: 20, check: 'OK' },
  ],
});
const forwardPlan = [{ id: 'fp1', date: '2026-03-12', layer: 'Second Layer', planned: 5 }];
const planOf = (m) => m.supply.filter((s) => s.stage === 'coating_plan');
const build = (extra) => buildModel({ ...raw, ...extra }, { today: TODAY });

test('a planned conversion counts as supply and replaces the Forward Projection coating plan', () => {
  const empty = build({ planSkus, planITapes: forwardPlan });
  assert.equal(empty.planStatus, 'empty');
  assert.equal(empty.planSource, 'forward');
  assert.ok(empty.pool.some((x) => x.stage === 'coating_plan')); // old coating plan still stands in
  const m = build({ ...chain(), planITapes: forwardPlan });
  assert.equal(m.planSource, 'plan');
  assert.deepEqual(planOf(m).map(({ sku, units, ready, conf, ref }) => ({ sku, units, ready, conf, ref })), [{ sku: 'skuA', units: 2000, ready: '2026-03-29', conf: 0.4, ref: 'CV-1 (CP-1)' }]);
  assert.ok(!m.pool.some((x) => x.stage === 'coating_plan')); // not counted twice
  assert.equal(m.skus[0].boxesPerMt, 1000);
  assert.equal(m.plan.needs.length, 0); // paper and RM fully reserved
  assert.equal(m.plan.sheeting[0].unallocated, 100); // 600 sheets cut, 500 given to a convertor
  // Counted only in the full-pipeline view.
  const at = (minConf) => computeBoard(m, { minConf, includeForecast: false, forecastConfidences: [], usePool: false }).rows[0].projected[11];
  assert.equal(at(0.4) - at(0.7), 2000);
  const cancelled = build(chain({ run: { status: 'Cancelled' } }));
  assert.equal(cancelled.plan.runs.length, 0);
  assert.equal(planOf(cancelled).length, 0);
  assert.equal(planOf(build(chain({ conv: { status: 'Cancelled' } }))).length, 0);
  const noQty = build(chain({ run: { baseKg: null } }));
  assert.equal(noQty.plan.runs[0].state, 'incomplete');
  assert.equal(planOf(noQty).length, 0);
  // Rows come back from Airtable in any order; the page lists them by their number.
  const two = chain();
  two.ppConv = [{ ...two.ppConv[0], id: 'cv2', no: 2, sheets: 100, boxes: 400 }, two.ppConv[0]];
  assert.deepEqual(build(two).plan.conversions.map((c) => c.label), ['CV-1', 'CV-2']);
  const noSku = build(chain({ conv: { sku: 'ZZ' } }));
  assert.match(noSku.plan.conversions[0].problem, /not in Production_ZC/);
  assert.equal(planOf(noSku).length, 0);
});

test('an unreadable Production Plan base does not stop the build', () => {
  const m = build({ planITapes: forwardPlan, _unavailable: ['planSkus', 'ppRuns', 'ppConv'] });
  assert.equal(m.planStatus, 'unreadable');
  assert.equal(m.planSource, 'forward');
  assert.ok(m.alerts.some((a) => a.area === 'Production plan' && /could not be read/.test(a.message)));
  assert.ok(m.pool.some((x) => x.stage === 'coating_plan'));
});

test('a run slips when its date has passed or its paper arrives late; a started run claims its reels', () => {
  const onHand = [{ id: 'l1', lot: 'LOT-1', typeName: 'Kraft', deckle: '1000', kg: 2500, received: '2026-02-15', status: 'Received' }];
  const late = build(chain({ run: { inDate: '2026-02-20', outDate: '2026-02-22' }, conv: { fgReady: '2026-03-11T00:00:00.000Z' }, lots: onHand }));
  assert.equal(late.plan.runs[0].slipDays, 12);
  assert.equal(planOf(late)[0].ready, '2026-03-23'); // starts today, everything after it moves by the same 12 days
  assert.ok(late.alerts.some((a) => a.severity === 'serious' && /CP-1/.test(a.message)));
  // Paper reserved for the run arrives three days after the run is meant to start.
  const waiting = build(chain({ lots: [{ id: 'l1', lot: 'LOT-1', typeName: 'Kraft', deckle: '1000', kg: 2500, expected: '2026-03-13', status: 'In transit' }] }));
  assert.equal(waiting.plan.runs[0].start, '2026-03-13');
  assert.equal(planOf(waiting)[0].ready, '2026-04-01');
  assert.ok(waiting.alerts.some((a) => a.severity === 'serious' && /LOT-1 only arrives on 2026-03-13/.test(a.message)));
  // An expected date that has passed without the lot being received means: not before today.
  const overdue = build(chain({ run: { inDate: '2026-03-05' }, lots: [{ id: 'l1', lot: 'LOT-1', typeName: 'Kraft', deckle: '1000', kg: 2500, expected: '2026-03-01', status: 'Ordered' }] }));
  assert.equal(overdue.plan.paperLots[0].overdue, true);
  assert.equal(overdue.plan.runs[0].slipDays, 0); // arrives "today", before the run
  const coating = [{ id: 'r1', reel: 'R1', facility: 'Coater One', pass2: '2026-03-01', kg: 3000, mtn: [] }];
  const idle = build({ ...chain(), coating });
  assert.equal(Math.round(idle.pool.find((x) => x.stage === 'reels_coater').kg), 2940); // 3,000 kg less 2% sheeter wastage
  const started = build({ ...chain({ run: { status: 'Started', inDate: '2026-03-02' } }), coating });
  assert.equal(Math.round(started.pool.find((x) => x.stage === 'reels_coater').kg), 2863); // 78.75 kg of it is the planned conversion's paper
  assert.equal(planOf(started)[0].units, 2000);
});

test('an MTN number hands the run over to the real lot, with plan vs actual', () => {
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
    const m = build({ ...real, ...chain({ run: { status: 'Started', mtn: typed } }) });
    assert.equal(planOf(m).length, 0); // the real lot is counted instead
    const run = m.plan.runs[0];
    assert.equal(run.state, 'handed');
    assert.deepEqual(run.planned, [{ sku: 'skuA', boxes: 2000 }]);
    assert.deepEqual({ ...run.actual }, {
      mtnNumbers: ['MT/26/7'], mtnDate: '2026-02-20', paperKg: 300, sheetsMade: 1600, lots: 1, boxesMade: 900, boxesToCome: 0,
      bySku: [{ sku: 'skuA', made: 900, toCome: 0 }], stage: 'Partly converted, paper left at the sheeter', fgDate: '2026-03-05', finished: false,
    });
    // A run that is already coated no longer takes paper in the material calendar.
    assert.equal(m.plan.ledger.find((g) => g.kind === 'paper').events.some((e) => e.out > 0), false);
    assert.equal(m.plan.ledger.find((g) => g.kind === 'paper').end, 500);
  }
  const wrong = build({ ...real, ...chain({ run: { mtn: 'MT/26/99' } }) });
  assert.equal(wrong.plan.runs[0].actual, null);
  assert.ok(wrong.alerts.some((a) => a.severity === 'serious' && /not in MTN_Log/.test(a.message)));
});

test('materials: what to reserve, what to buy and by when', () => {
  // 1,500 of the 2,000 kg reserved; the lot has 1,000 kg free, so nothing needs buying.
  const reserveMore = build(chain({ paperAlloc: [{ id: 'pa1', run: ['r1'], lot: ['l1'], kg: 1500, check: 'OK' }] }));
  assert.deepEqual(reserveMore.plan.needs.map(({ kind, short, canReserve, buy, orderBy }) => ({ kind, short, canReserve, buy, orderBy })),
    [{ kind: 'paper', short: 500, canReserve: 500, buy: 0, orderBy: null }]);
  assert.deepEqual(reserveMore.plan.needs[0].from, [{ name: 'LOT-1', kg: 500, arrives: '2026-03-06' }]);
  // The lot holds only 1,800 kg: 300 can still be reserved, 200 must be bought, 14 days ahead of the run.
  const buy = build(chain({ lots: [{ id: 'l1', lot: 'LOT-1', typeName: 'Kraft', deckle: '1000', kg: 1800, expected: '2026-03-06', status: 'Ordered' }], paperAlloc: [{ id: 'pa1', run: ['r1'], lot: ['l1'], kg: 1500, check: 'OK' }] }));
  const need = buy.plan.needs[0];
  assert.deepEqual([need.canReserve, need.buy, need.orderBy, need.late], [300, 200, '2026-02-24', true]);
  assert.ok(buy.alerts.some((a) => a.severity === 'serious' && /needs 200 kg more Kraft, 1000 mm/.test(a.message)));
  // A lot of another deckle does not fit, and a cancelled lot reserves nothing.
  const wrongDeckle = build(chain({ lots: [{ id: 'l1', lot: 'LOT-1', typeName: 'Kraft', deckle: '1200', kg: 5000, expected: '2026-03-06', status: 'Ordered' }], paperAlloc: [] }));
  assert.deepEqual([wrongDeckle.plan.needs[0].canReserve, wrongDeckle.plan.needs[0].buy], [0, 2000]);
  const dead = build(chain({ lots: [{ id: 'l1', lot: 'LOT-1', typeName: 'Kraft', deckle: '1000', kg: 2500, expected: '2026-03-06', status: 'Cancelled' }] }));
  assert.equal(dead.plan.runs[0].paperReserved, 0);
  assert.equal(dead.plan.needs[0].buy, 2000);
  // RM: 5 of the 20 kg of Pass II RM reserved, 45 kg free in the batch.
  const rm = build(chain({ rmAlloc: [{ id: 'ra3', run: ['r1'], batch: ['b3'], kg: 5, check: 'OK' }] }));
  assert.deepEqual(rm.plan.needs.map((x) => [x.material, x.short, x.canReserve, x.buy]),
    [['Pass I RM (1) - Alginate', 40, 40, 0], ['Pass I RM (2) - Glycerol', 40, 40, 0], ['Pass II RM', 15, 15, 0]]);
  // Calendar: the lot arrives, the run takes its paper, 500 kg is left.
  const paper = build(chain()).plan.ledger.find((g) => g.kind === 'paper');
  assert.deepEqual(paper.events.map((e) => [e.date, e.in, e.out, e.balance]), [['2026-03-06', 2500, 0, 2500], ['2026-03-10', 0, 2000, 500]]);
  assert.equal(paper.short, null);
  const tight = build(chain({ lots: [{ id: 'l1', lot: 'LOT-1', typeName: 'Kraft', deckle: '1000', kg: 1200, expected: '2026-03-06', status: 'Ordered' }], paperAlloc: [] })).plan.ledger.find((g) => g.kind === 'paper');
  assert.deepEqual(tight.short, { date: '2026-03-10', kg: 800 });
  // Lead time comes from the log once three lots have an order date and an arrival date.
  const lot = (i) => ({ id: `l${i}`, lot: `LOT-${i}`, typeName: 'Kraft', deckle: '1000', kg: 1000, orderDate: '2026-02-01', expected: `2026-02-${10 + i}`, received: `2026-02-${10 + i}`, status: 'Received' });
  assert.equal(build(chain({ lots: [lot(1), lot(2), lot(3)] })).params.paperLeadDays, 11);
  assert.equal(build(chain()).params.paperLeadDays, 14);
});

test('expected yield: ups per kg of sheet, boxes per kg of base paper, and past lots', () => {
  const c = build(chain()).plan.conversions[0];
  assert.equal(+c.sheetKg.toFixed(2), 78.75); // 500 sheets of 157.5 g
  assert.equal(+c.upsPerKg.toFixed(2), 25.4);
  assert.equal(+c.baseKg.toFixed(2), 75); // coated paper is 5% heavier than the base paper
  assert.equal(+c.perBaseKg.toFixed(2), 26.67);
  assert.equal(c.pastPerKg, null); // no completed lot to compare with
  const routes = build({ ...chain(), ppRoutes: [{ id: 'rt1', sku: 'A', size: '1000 x 500', convertor: 'Conv One', ups: 4, wastage: 0.05, leadDays: 5, active: true, sheetG: 157.5 }] }).plan.routes;
  assert.equal(+routes[0].upsPerKg.toFixed(2), 24.13);
});

test('plan vs demand: boxes still to plan, by month, back-scheduled', () => {
  const forecast = [{ id: 'f1', month: '2026-04-01', sku: ['skuA'], qty: 3000, confidence: 'Committed' }];
  const o = { includeForecast: true, forecastConfidences: ['Committed', 'Likely'] };
  // No plan: 500 left after PO-1, then April takes 3,000. Safety stock is 100.
  const bare = computePlan(build({ forecast, planSkus }), o).rows[0];
  assert.equal(Math.round(bare.toPlanTotal), 2600);
  assert.deepEqual(bare.suggestions.map((s) => ({ month: s.month, boxes: Math.round(s.boxes), neededBy: s.neededBy, startBy: s.startBy, late: s.late, mt: +s.paperMt.toFixed(2), orderPaperBy: s.orderPaperBy, paperLate: s.paperLate })),
    [{ month: '2026-04', boxes: 2600, neededBy: '2026-03-30', startBy: '2026-03-11', late: false, mt: 2.6, orderPaperBy: '2026-02-25', paperLate: true }]);
  // With 2,000 planned for 29 Mar the gap shrinks to 600 and moves to late April.
  const planned = computePlan(build({ forecast, ...chain() }), o).rows[0];
  assert.equal(planned.plannedTotal, 2000);
  assert.equal(Math.round(planned.toPlanTotal), 600);
  assert.equal(planned.suggestions[0].neededBy, '2026-04-20');
  assert.equal(Math.round(planned.withPlan[3] - planned.without[3]), 2000);
  assert.equal(planned.statusWithout[8], 'short');
  // Ignoring forecast, the open PO is covered and nothing needs planning.
  assert.equal(computePlan(build({ forecast, planSkus }), { includeForecast: false, forecastConfidences: [] }).rows[0].toPlanTotal, 0);
});
