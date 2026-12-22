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
  // The detailed plan: materials -> coating runs -> sheeting -> conversion. Computed columns
  // (needs, balances, boxes, checks) are read as Airtable works them out.
  ppPaper: {
    base: 'plan', id: 'tblBHDM6j6I13jtGc', optional: true, // Paper Procurement: one row per lot
    fields: {
      lot: 'fldVQ2rW6TSwWjMh2', typeName: 'fldKbBtcNCeUvFy2b', deckle: 'fldY6crYJ624CS7KK', kg: 'fldXn95g4taeYB3Co',
      supplier: 'fldttIODNZIDeIEOY', deliveredTo: 'fldbisD20BPouiATH', orderDate: 'fldmrRbvO1x3K8Wey',
      expected: 'fldTKIl0OUEfVnVxV', received: 'fldVerwTjKiqfvReE', status: 'fld5hXv1LwLDjjtFU',
    },
  },
  ppRm: {
    base: 'plan', id: 'tblTsuAdVwssBmaV4', optional: true, // RM Log: one row per batch
    fields: {
      batch: 'fldnVORG7dMKvHQkl', material: 'fldpoUZNzjlSQbyLY', kg: 'fldGfZyKIPHUsQIFv', supplier: 'fldPPICvTutNSDqps',
      heldAt: 'fld5WDdIVKeGdClG1', orderDate: 'fldl7DQPcoKmsROIp', expected: 'fldxuqFYNKGUn4ZFs',
      received: 'fldA55JmofxCiJ1sf', status: 'fldkOQVSuUVJDB2KU',
    },
  },
  ppRuns: {
    base: 'plan', id: 'tbl3BS3Pum8BTArtJ', optional: true, // Coating Plan: one row per run
    fields: {
      no: 'fldVzjoOVcWF0zayO', coater: 'fldjxUkjF4HIYz4lm', inDate: 'fldnEH2kHL8I16wPu', outDate: 'fldeIdfbMK7IFZQRQ',
      paperType: 'fldJQ1uemsR6ERzOd', deckle: 'fldgqjRpHIaIcMwjd', treatment: 'fldp2BJLEc898f9M7', baseKg: 'fldUtVIdmCG4F5uvI',
      dispatchTo: 'fldkKtInfKp6PpD1v', status: 'fldpN2yUL5Gs4OWdF', mtn: 'fldwsPJ7pvHh3wbH5',
      rm1Need: 'fldMogtoeBWABS1Dn', rm2Need: 'fldXB5tiCHmx9c9TO', rm3Need: 'fldzXTSObiM0rgAz7', coatedKg: 'fldokCXoCeaU4EpMO',
      sheetingKg: 'fldGVSVXC6ZbGnsUx', check: 'fldHrSvEEhDgrlkeZ',
    },
  },
  ppPaperAlloc: {
    base: 'plan', id: 'tblcWmK8rJAuwFbT6', optional: true, // kg of one paper lot reserved for one run
    fields: { run: 'fldP2ZEXj6WHntrfC', lot: 'fldpZRFsuiFkxyYEs', kg: 'fld4eNdoXn0M0q9Az', check: 'fldjE8CdJBcdWn3bi' },
  },
  ppRmAlloc: {
    base: 'plan', id: 'tbl1F3hJhTzXFT3mK', optional: true, // kg of one RM batch reserved for one run
    fields: { run: 'fldQRl7BHPHgH0KrK', batch: 'fld23zSEC6fMxHJmn', kg: 'fld4GuYYCSz6EmStN', check: 'fldhZaLJ7AIrdrBe3' },
  },
  ppSheeting: {
    base: 'plan', id: 'tbl7XjqoSr46Ds6PH', optional: true, // one sheet size cut from one run
    fields: {
      no: 'fldF4FjSWaJgEZrNh', run: 'fldAvcwM4JuFckHJb', sheeter: 'fldrRFf1Tx1OpWmdI', size: 'fldOYSoR6vAAGAdye',
      sheets: 'fldKm1ZwalVtmI5Yi', sheetG: 'fldfE5OO56PFFhWvw', sheetedKg: 'fldDburNfn17m2LhB', coatedKg: 'fldeBILQd67oqDQNS',
      inDate: 'fldXw6JoXXmuxHvNn', outDate: 'flde26XtFuEJPpo8N', status: 'fldRSa5uawx2WLz9w', lot: 'fldVbEYJCHHtnmCvY',
      allocated: 'fldmJaDIDrtOylQC9', check: 'fldipYwImPcvlmpb2',
    },
  },
  ppConv: {
    base: 'plan', id: 'tbl4YITYMujgldfrI', optional: true, // sheets to one convertor for one SKU
    fields: {
      no: 'fldN1vIaHc7ob8g68', sheeting: 'fld6zSk9CP0y90tEL', sku: 'fld38JgIYzrOwdAVo', convertor: 'fldiRuKSbOorEC2D3',
      sheets: 'fldFZGBi3BXWkGpdX', ups: 'fldNeASEMaLbYCPLZ', sheetG: 'fldPhmXu45VRhSTia', boxes: 'fldqmjgfXJnXeV1eV',
      sheetsIn: 'fld14XDbCnfM7MHXE', fgReady: 'fldBct59tRQP7naIy', status: 'fld7wO7sKC33typ8e',
      demandCovered: 'fldYfUMO0Pr4oMi9V', check: 'fldBewOrm2vEKpdxX',
    },
  },
  ppRoutes: {
    base: 'plan', id: 'tblUhLakPSpSj30AA', optional: true, // which sheet size runs at which convertor for which SKU
    fields: {
      sku: 'fld7lsrWwrsucQX16', size: 'fldUIU1EYfgIItfGC', convertor: 'fld9W3oKZXSNvHxD5', ups: 'fldwnzZwLGuaYxMcX',
      wastage: 'fldfIvACKJyjhs9Nw', leadDays: 'fldbhJNcSylspoUF1', active: 'fld5W8mrrS3mA9N1o', sheetG: 'fldtucvGNDUoIIG4c',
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
  planLeadDays: 19, // coating start -> FG ready, for back-scheduling what still needs planning
  planMtnGraceDays: 7, // a started coating run with no MTN number this many days after its Out Date is flagged
  paperLeadDays: 14, // order -> arrival for base paper, when Paper Procurement has no lot with both dates
  rmLeadDays: 7, // order -> arrival for RM, when the RM Log has no batch with both dates
};
