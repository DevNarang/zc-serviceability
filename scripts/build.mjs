// Build the static site into dist/.
//   node scripts/build.mjs                 -> fetch live Airtable data (needs AIRTABLE_TOKEN)
//   node scripts/build.mjs --raw file.json -> build from a saved raw snapshot instead
//   node scripts/build.mjs --save-raw f    -> also save the fetched raw snapshot (keep it out of git)
// If DASHBOARD_PASSPHRASE is set, the data is encrypted (AES-GCM, PBKDF2 key) and the page
// asks for the passphrase. Without it the data is published in clear text.
import { readFile, writeFile, mkdir, cp, rm } from 'node:fs/promises';
import { webcrypto as crypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { fetchAll } from './fetch.mjs';
import { buildModel } from './model.mjs';
import { DEFAULTS } from './config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };

function todayIn(tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

const b64 = (buf) => Buffer.from(buf).toString('base64');
export async function encrypt(json, passphrase, iterations = 250000) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, baseKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(json));
  return { v: 1, kdf: 'PBKDF2-SHA256', iterations, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

async function main() {
  // In CI, never publish clear-text data unless explicitly allowed.
  if (process.env.CI && !process.env.DASHBOARD_PASSPHRASE && process.env.ALLOW_UNENCRYPTED !== 'true') {
    throw new Error('DASHBOARD_PASSPHRASE secret is not set — refusing to publish unencrypted data. Add the secret (or set ALLOW_UNENCRYPTED=true to publish in the clear).');
  }
  const rawPath = arg('--raw');
  let raw;
  if (rawPath) raw = JSON.parse(await readFile(rawPath, 'utf8'));
  else {
    console.log('Fetching Airtable…');
    raw = await fetchAll(process.env.AIRTABLE_TOKEN);
    const save = arg('--save-raw');
    if (save) await writeFile(save, JSON.stringify(raw, null, 1));
  }
  const today = arg('--today') || todayIn(DEFAULTS.timeZone);
  const model = buildModel(raw, { today });
  console.log(`Model for ${today}: ${model.supply.length} supply items, ${model.pool.length} pool items, ${model.demand.length} demand items, ${model.alerts.length} alerts`);

  const dist = path.join(root, 'dist');
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await cp(path.join(root, 'site'), dist, { recursive: true });
  const json = JSON.stringify(model);
  const pass = process.env.DASHBOARD_PASSPHRASE;
  if (pass) {
    await writeFile(path.join(dist, 'data.enc.json'), JSON.stringify(await encrypt(json, pass)));
    console.log('Wrote dist/data.enc.json (encrypted)');
  } else {
    await writeFile(path.join(dist, 'data.json'), json);
    console.log('Wrote dist/data.json (NOT encrypted — set DASHBOARD_PASSPHRASE to protect it)');
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
