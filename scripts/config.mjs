// Airtable field map. Field IDs (not names) are used so renaming a column in
// Airtable does not break the tracker. Each table maps tracker keys -> field IDs.

export const BASES = {
  production: 'apps0zZdhPm7vAiua', // Production_ZC
  forward: 'appx7cEY9eMd2rF1F', // Forward Projection
  plan: 'appIWzQTnC7zKdmjy', // Production Plan
};

export const TABLES = {
  skus: {
    base: 'production', id: 'tblB2bAgxjfgCXEY3', // Commercial SKUs
    fields: {
      code: 'fldJYN8xW41S7TkJS', client: 'fldgyjAYwJMAjSG0A', type: 'fld6847Plv4wGbJiw',
      ups: 'fldeZb1yVNgxMAj2x', sizes: 'fldnrYmCkXTG95uOg', safety: 'flduxNqbglhN22QmD',
    },
  },
  fgSkuMaster: {
    base: 'production', id: 'tbl6rwDfIijQoox1F', // legacy FG_SKU_Master (used by Sheeting_Log allocations)
    fields: { name: 'fld6eC1D74KIZDo4p' },
  },
  facilities: {
    base: 'production', id: 'tblrtfPv6ksyM27wY',
    fields: {
      name: 'fldpzYPxhNQ92eVcQ', type: 'fldEGskiZQzrLGlb3', city: 'fldGIhHNGHIMsLGWH',
      aliases: 'fldc8s3HJe42evpU3', wastage: 'fldYRzzgzbUjrdo4O', leadDays: 'fldHWpL95GzNRrLmJ',
      sheetDays0: 'fld7lO34J7OafzE1i', sheetDays5: 'fldVHxQyjjNbWermx', sheetDays15: 'fldDab0W9TUrG60GB',
      transitIn: 'fld8EYb3ZABvT3LYu', active: 'fldDyLyg8QN36IXYk',
    },
  },
  movements: {
    base: 'production', id: 'tblwUNeDLrL7Bp8YJ', // FG_Movements
    fields: {
      num: 'fld1bIopwsg5nEMtf', date: 'fldwOzYESyLGQMI0h', facility: 'fldhN75jvc3cxCZ4E',
      sku: 'fld6u02LcdB3dQdLt', type: 'fldLCEtaEyX0Aq2wX', qty: 'fld8qJFRmGWQT21J3',
      transferTo: 'fldwr0jSms7rkN2kr', lot: 'fldsk9o13hNruyW7N', po: 'fldB2Gursd4FZ0kxy',
    },
  },
  forecast: {
    base: 'production', id: 'tblE362OiqBh7p0Bq', // Demand_Forecast
    fields: {
      month: 'fldqQSsTlK8Y80UaG', sku: 'fldARpPO5BDYc2vcZ', city: 'fldGTR8VWk0N9BYPD',
      qty: 'fldaY7GP9EwN2ecNg', confidence: 'fldGUxslxCyrorpy4',
    },
  },
  pos: {
    base: 'production', id: 'tbl0zd1mj5DwKQ37N', // PO_Dispatch Data
    fields: {
      key: 'fldjqJloI2Si28PkQ', po: 'fldDoTblZjFF8bn3j', sku: 'fldlS6oxKORlsY4cA',
      qty: 'fld3d54TRIHhgX4Y4', poDate: 'fldrFIAfBFrApQVVI', status: 'fldElUC7Ta2vRgTWm',
      city: 'fldieKT7loObDfO86', dispatchDate: 'fldB4VOg6La4GLn1y', requiredDate: 'fld4gzltEyJKrVHtD',
      dispatchedQty: 'fldqwPv9LQE0iSgVl', allocations: 'fldalvlOd4oP3TiIN',
    },
  },
  allocations: {
    base: 'production', id: 'tblRsJ3IvdaCZv54I', // PO_Allocation
    fields: { po: 'fld6q3Zm8QPneZ0Xh', lot: 'fldSwBGZA9W7JMtqu', qty: 'fld5O8uDhG9g6hT7L' },
  },
  conversion: {
    base: 'production', id: 'tbllqbjQHrF0kAO5a', // Conversion_Log
    fields: {
      code: 'fldw1qwja19STwXMR', transfer: 'fldKC7fdg9btnFnye', status: 'fld0q1kn2wbdtiZyO',
      convertor: 'fldJxp6ZjOLaeJDTG', sheets: 'fldUzLNgOI8BYW1dg', ups: 'fldMxepNIzaOkP5I9',
      received: 'fldbxHQsMyDkKfOoe', expectedDate: 'fldSTRgoGL6eCRCin', actualDate: 'fldOvv30GzDNoXVni',
      sku: 'fldCfo4nlQB6Hf2ze', actualUnits: 'flddrpI4pnOCUAnNi',
    },
  },
  transfers: {
    base: 'production', id: 'tblGQH9rRhTG8M4nj', // Convertor_Transfers
    fields: {
      code: 'fldndZEkgiwZG2ysY', lots: 'fldAxUYAU4cR3eOyg', sheets: 'fldRrjSCBXVbSd9W3',
      convertor: 'fldGMyAiKSJKqI89R', date: 'fldw5n4mLYGmMm72d',
    },
  },
  sheeting: {
    base: 'production', id: 'tblL6UBZgoOQqNYIQ', // Sheeting_Log
    fields: {
      lot: 'fldh0R5bRoQdlzVXr', status: 'fldViBbc2wr3fQ6rM', inward: 'fldsKeXYj9XIAvU8o',
      cutWidth: 'fldaaEuO4q1MGmT4n', sheetsExpected: 'fldwisdTlTKSBoylv', outExpected: 'fldmffWzOmlWATATk',
      sheetsActual: 'fld3VuZC4SOb7FUL1', gsm: 'fldhyHeqnMxoflTGK', deckle: 'fldtb6vfCEh4zehiO',
      facility: 'fldPWNIiPBsoJF98N', outActual: 'fldaIjfH2rUjQgSFV', allocatedSku: 'fldqzjxIPYWp4ITLC',
      mtn: 'fldcjiShKeMAOrXQW',
    },
  },
  mtn: {
    base: 'production', id: 'tblCwTGYqXx4E1xAJ', // MTN_Log (coater -> sheeter)
    fields: {
      name: 'fld5l5ECVELLREmnn', number: 'fldGXrZn9Gu972N4w', date: 'fldRVYjodNZcy7jPi',
      coater: 'fldeNeBrtaDYTUogC', kg: 'fld2CCZo0smqjRccN', sheetingLots: 'fldhYdfYGBE2MUCog',
    },
  },
  coating: {
    base: 'production', id: 'tblvVF3apTw2QMeCx', // Coating_Log
    fields: {
      reel: 'fld9kKqJr8867RR5W', dispatchStatus: 'fldzgqxeNUNElqfAj', facility: 'fldK6hiQXeXq0W6oQ',
      pass1: 'fld6G5IanSycBIqve', pass2: 'fldUzECMI9pQ6dccQ', kg: 'fldacDiXN3rWrlfbK', mtn: 'fldZSBooiFpFALxcs',
    },
  },
  planITapes: {
    base: 'forward', id: 'tblazzBWz1pTfJWqD', coater: 'iTapes',
    fields: { date: 'fldsk2J3OPKeCpC8g', layer: 'fldlzlIYLoWoylnrG', planned: 'fldbJsSxeazhlDTdk', actual: 'fldBBcTy89M7pdGE2' },
  },
  planDelkart: {
    base: 'forward', id: 'tblc06ds3Z7JUa1gN', coater: 'Delkart',
    fields: { date: 'fld8zVa0IU2JY41Ns', layer: 'fldxdkiaxRX594rpO', planned: 'flda0XSlD5qU2b5wN', actual: 'fldnDV82d69pMw3VB' },
  },
  planDM: {
    base: 'forward', id: 'tbllsZqMh5J0kqtye', coater: 'DM Papers',
    fields: { date: 'fldoUa21suT15ccyb', layer: 'fldy3zCSMftuj2Oef', planned: 'fldNOzr3mPGshwjez', actual: 'fld8F0savINuEFejg' },
  },
  // Production Plan base. "optional": if the token can't read it, the build carries on
  // without it and the page says so.
  planSkus: {
    base: 'plan', id: 'tblEzSyjCGqDwo98s', optional: true,
    fields: { code: 'fldj5pSv3eZ3xSA1E', boxesPerMt: 'fldbn0QCLnxTYSWzE' },
  },
  prodPlan: {
    base: 'plan', id: 'tbl3HXaLaRwuRAKUY', optional: true, // one row per planned batch
    fields: {
      no: 'fldPRGRx42UO0otzF', sku: 'fldUfoNjNw2xpvIFj', boxes: 'fldkuD5lwbwP7Pylb', paperMt: 'fld2xroYQoqVnHXWV',
      coater: 'fldvV0m9WqRqG69c3', sheeter: 'fldyvgqaKSXl1LVfJ', convertor: 'fldj2BscWOur551CM',
      coatingDate: 'fldAfhLpOeGvutRmu', fgDate: 'fld87riV6SvvPAbFq', fgReady: 'fldxdlpwrUnLsXgmH',
      status: 'fldLq0Qd6voxh66WH', mtn: 'fldt6GJtQLgXFDflm', demandCovered: 'fldRF8EHJVLPggItv', notes: 'fldyoWZwuM0u137YG',
    },
  },
};

// Planning assumptions used when Airtable has no value. Shown on the page.
export const DEFAULTS = {
  timeZone: 'Asia/Kolkata',
  transitDays: 2, // between any two sites when Facilities > Transit Days In is blank
  convertorLeadDays: 10, // sheets arriving -> FG ready, when the convertor has no lead time
  convertorWastage: 0.03,
  sheeterWastage: 0.02,
  defaultSheeter: 'Rudra Papers',
  defaultConvertor: 'V Print Tech', // used to time unassigned sheets / reels
  gsm: 315,
  poLeadDays: 7, // required date for POs logged without one = PO date + this
  overdueBufferDays: 2, // overdue lots are assumed to land this many days from today
  secondPassPendingDays: 3,
  sheetingDays: 5, // when the sheeter has no sheeting-days band
  agedSheetDays: 30,
  sheetTolerance: 0.005, // sheet-count differences below this share are treated as counting noise
  horizonWeeks: 12,
  planLeadDays: 19, // coating start -> FG ready, for planned batches with no FG date and for back-scheduling
  planMtnGraceDays: 7, // a "Started" batch with no MTN number after this many days is flagged
};
