// Reads every table the tracker needs from Airtable (read-only) and returns
// { tableKey: [{ id, key: value, ... }] } with plain values.
import { BASES, TABLES } from './config.mjs';

const API = 'https://api.airtable.com/v0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Airtable returns errors / NaN as objects; treat those as empty.
function clean(v) {
  if (v && typeof v === 'object' && !Array.isArray(v) && ('specialValue' in v || 'error' in v)) return null;
  if (Array.isArray(v)) return v.map(clean).filter((x) => x !== null && x !== undefined);
  return v ?? null;
}

async function fetchTable(token, key, def) {
  const baseId = BASES[def.base];
  const fieldIds = Object.values(def.fields);
  const rows = [];
  let offset;
  do {
    const qs = new URLSearchParams({ returnFieldsByFieldId: 'true', pageSize: '100' });
    fieldIds.forEach((f) => qs.append('fields[]', f));
    if (offset) qs.set('offset', offset);
    let res;
    for (let attempt = 0; attempt < 4; attempt++) {
      res = await fetch(`${API}/${baseId}/${def.id}?${qs}`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.status !== 429) break;
      await sleep(1500 * (attempt + 1));
    }
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Airtable ${key} (${def.id}) -> HTTP ${res.status}: ${body.slice(0, 300)}`);
    }
    const json = await res.json();
    for (const rec of json.records) {
      const row = { id: rec.id };
      for (const [k, fid] of Object.entries(def.fields)) row[k] = clean(rec.fields[fid]);
      rows.push(row);
    }
    offset = json.offset;
    await sleep(220); // stay under 5 requests / second / base
  } while (offset);
  return rows;
}

export async function fetchAll(token) {
  if (!token) throw new Error('AIRTABLE_TOKEN is not set');
  const raw = {};
  for (const [key, def] of Object.entries(TABLES)) {
    raw[key] = await fetchTable(token, key, def);
    console.log(`  ${key.padEnd(14)} ${String(raw[key].length).padStart(5)} rows`);
  }
  return raw;
}
