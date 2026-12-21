// Pieces both pages use: formatting, the passphrase gate, tooltips and the Refresh button.

export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const cf = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumSignificantDigits: 3 });
export const n = (v) => nf.format(Math.round(v || 0));
export const c = (v) => (Math.abs(v) < 1000 ? n(v) : cf.format(Math.round(v)));
export const d = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '—');
export const STATUS = {
  ok: { icon: '✓', label: 'Covered' }, low: { icon: '!', label: 'Below safety stock' }, short: { icon: '✕', label: 'Short' },
};
export const asOf = (model) => `Data as of ${new Date(model.generatedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST · planning date ${d(model.today)}`;

// ---------- loading (plain or passphrase-protected data) ----------
export async function load() {
  let res = await fetch('data.enc.json', { cache: 'no-store' });
  if (!res.ok) {
    res = await fetch('data.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('No data file found. Has the build run?');
    return res.json();
  }
  const enc = await res.json();
  const saved = sessionStorage.getItem('ss-pass');
  if (saved) { try { return await decrypt(enc, saved); } catch { sessionStorage.removeItem('ss-pass'); } }
  return new Promise((resolve) => {
    $('gate').hidden = false;
    $('gate-pass').focus();
    $('gate-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('gate-error').textContent = 'Unlocking…';
      try {
        const data = await decrypt(enc, $('gate-pass').value);
        sessionStorage.setItem('ss-pass', $('gate-pass').value);
        $('gate').hidden = true;
        resolve(data);
      } catch { $('gate-error').textContent = 'That passphrase did not work.'; $('gate-pass').value = ''; $('gate-pass').focus(); }
    });
  });
}
export async function decrypt(enc, pass) {
  const ub = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: ub(enc.salt), iterations: enc.iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub(enc.iv) }, key, ub(enc.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}

// ---------- refresh from the page ----------
// Starts the "Refresh dashboard" GitHub job with a token saved in this browser, follows
// the run, then reloads once the republished data is newer than what is on screen.
const REPO = 'DevNarang/zc-serviceability';
const WF_API = `https://api.github.com/repos/${REPO}/actions/workflows/refresh.yml`;
const TOKEN_KEY = 'ss-gh-token';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let refreshing = false;
let shownGeneratedAt = () => null; // set by wireRefresh: when the data on screen was built
const setStatus = (html) => { $('refresh-status').innerHTML = html; };
const showForget = () => { $('refresh-forget').hidden = !localStorage.getItem(TOKEN_KEY); };

async function gh(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY)}` },
  });
  if ([401, 403, 404].includes(res.status)) throw Object.assign(new Error('token refused'), { tokenRefused: true });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return res.status === 204 ? null : res.json();
}

async function latestGeneratedAt() {
  const res = await fetch(`data.enc.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) { const r2 = await fetch(`data.json?t=${Date.now()}`, { cache: 'no-store' }); return r2.ok ? (await r2.json()).generatedAt : null; }
  const pass = sessionStorage.getItem('ss-pass');
  return pass ? (await decrypt(await res.json(), pass)).generatedAt : null;
}

async function startRefresh() {
  if (refreshing) return;
  if (!localStorage.getItem(TOKEN_KEY)) { $('refresh-setup').hidden = false; $('token-input').focus(); return; }
  refreshing = true;
  $('refresh-btn').disabled = true;
  const shownAt = shownGeneratedAt();
  try {
    setStatus('Starting the refresh…');
    const before = await gh(`${WF_API}/runs?per_page=1`);
    const lastId = before.workflow_runs[0]?.id || 0;
    await gh(`${WF_API}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
    const t0 = Date.now();
    let done = false;
    while (!done && Date.now() - t0 < 10 * 60 * 1000) {
      await sleep(5000);
      const secs = Math.round((Date.now() - t0) / 1000);
      // Newest run since the click: a later run (e.g. the hourly one) may replace ours.
      const run = (await gh(`${WF_API}/runs?per_page=5`)).workflow_runs.filter((r) => r.id > lastId).sort((a, b) => b.id - a.id)[0];
      if (!run) setStatus(`Waiting for GitHub to start the job… ${secs}s`);
      else if (run.status !== 'completed' || run.conclusion === 'cancelled') setStatus(`Reading Airtable and rebuilding… ${secs}s (usually 1–2 minutes)`);
      else if (run.conclusion === 'success') done = true;
      else throw Object.assign(new Error('job failed'), { runUrl: run.html_url });
    }
    if (!done) throw new Error('it is taking longer than 10 minutes');
    setStatus('Loading the new data…');
    for (let i = 0; i < 12; i++) {
      const at = await latestGeneratedAt().catch(() => null);
      if (at && at !== shownAt) break;
      await sleep(5000);
    }
    location.reload();
  } catch (e) {
    if (e.tokenRefused) {
      localStorage.removeItem(TOKEN_KEY);
      showForget();
      setStatus('');
      $('token-error').textContent = 'GitHub refused the saved token. It may have expired, or it lacks Actions: Read and write on zc-serviceability. Paste a new one.';
      $('refresh-setup').hidden = false;
    } else if (e.runUrl) {
      setStatus(`The refresh failed. <a href="${esc(e.runUrl)}" target="_blank" rel="noopener">See what went wrong on GitHub</a>.`);
    } else {
      setStatus(`Could not refresh: ${esc(e.message)}.`);
    }
  } finally {
    refreshing = false;
    $('refresh-btn').disabled = false;
  }
}

// Links to a folded section (menu, cards) open it.
export function wireFolds() {
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href^="#"]');
    const sec = a && document.getElementById(a.getAttribute('href').slice(1));
    sec?.querySelector?.('details.fold')?.setAttribute('open', '');
  });
}

export function wireRefresh(getGeneratedAt) {
  shownGeneratedAt = getGeneratedAt;
  showForget();
  $('refresh-btn').addEventListener('click', startRefresh);
  $('refresh-close').addEventListener('click', () => { $('refresh-setup').hidden = true; });
  $('refresh-forget').addEventListener('click', () => { localStorage.removeItem(TOKEN_KEY); showForget(); setStatus('Token removed from this browser.'); });
  $('token-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = $('token-input').value.trim();
    $('token-input').value = '';
    if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(t)) { $('token-error').textContent = 'That does not look like a GitHub token (it should start with github_pat_).'; return; }
    localStorage.setItem(TOKEN_KEY, t);
    $('token-error').textContent = '';
    $('refresh-setup').hidden = true;
    showForget();
    startRefresh();
  });
}

// ---------- tooltip ----------
export function wireTips() {
  const tip = $('tip');
  document.addEventListener('mousemove', (e) => {
    const t = e.target.closest?.('[data-tip]');
    if (!t) { tip.hidden = true; return; }
    tip.innerHTML = t.dataset.tip;
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    tip.style.left = `${Math.min(e.clientX + 14, innerWidth - r.width - 8)}px`;
    tip.style.top = `${Math.min(e.clientY + 14, innerHeight - r.height - 8)}px`;
  });
}
export const tipRows = (rows) => rows.map(([k, v]) => `<div class="r"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
