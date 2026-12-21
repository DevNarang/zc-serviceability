# Sales Serviceability

A read-only decision page for leadership: **what can we promise, to whom, and by when?**
It reads Airtable (Production_ZC + Forward Projection) on a schedule, converts everything in
the pipeline into FG-equivalent units with a ready date and a confidence level, nets off open
POs and forecast, and publishes a static page on GitHub Pages.

Airtable stays the place where people work. Each party updates their own part through a form:

| Role | Form (Airtable, Production_ZC) | Writes to |
|---|---|---|
| Convertors, warehouse, dispatch | **FG Daily Movement** | `FG_Movements` |
| Ops team | **FG Stock Count** | `FG_Stock_Count` (kept in Airtable; the dashboard does not read it) |
| Sales | **New Customer PO** | `PO_Dispatch Data` |
| Sales | **Sales Forecast** | `Demand_Forecast` |
| Production (existing flow) | Coating_Log, MTN_Log, Sheeting_Log, Convertor_Transfers, Conversion_Log | unchanged |
| Planning | Facilities (lead times, wastage, transit) | `Facilities` |

## What the page shows

- **Availability board**: projected FG position per SKU for 12 weeks, with what can still be promised.
- **Promise check**: SKU + qty + date gives Yes / Partly / No, the earliest full date and the confidence it rests on.
- **Pipeline by stage**: FG at the warehouse, FG at convertors, in conversion, sheets, reels at the sheeter, reels at the coater, coating plan.
- **Flexible pool**: paper not yet tied to a SKU, in kg, with what it could become.
- **Lots in flight**, **data-health alerts**, **service history**, **assumptions**.

Scenario switches: which stages to count (Firm / Probable / Full pipeline), whether to reserve for
forecast (and upside), and whether to use the flexible pool.

## How it runs

`.github/workflows/refresh.yml` runs every hour (see below), on every push, and on demand
(Actions → *Refresh dashboard* → *Run workflow*). It:

1. runs the tests (`npm test`),
2. fetches Airtable read-only (`scripts/fetch.mjs`) and builds the model (`scripts/model.mjs`),
3. writes `dist/` (the page in `site/` + the data) and deploys it to GitHub Pages.

No Airtable token ever reaches the browser. The page only receives the computed data.

### What keeps it hourly

GitHub's cron never fired for this repository, so `.github/workflows/hourly-loop.yml` keeps time:
it waits on the timer of the `hourly-timer` environment (60 minutes, no runner used while waiting),
starts *Refresh dashboard*, then queues its own next round, day and night.

- **Change the interval:** Settings -> Environments -> `hourly-timer` -> Wait timer.
- **Stop it:** cancel the waiting *Hourly refresh loop* run. **Restart it:** *Run workflow*, or push to `main`.
- `watchdog.yml` is a cron-based backup that restarts the loop if it ever stops.

### Repository secrets

| Secret | What it is |
|---|---|
| `AIRTABLE_TOKEN` | Airtable personal access token, scopes **`data.records:read`** only, access to **Production_ZC** and **Forward Projection**. |
| `DASHBOARD_PASSPHRASE` | Required in CI (the build refuses to publish without it unless the repo variable `ALLOW_UNENCRYPTED=true` is set). The data is then encrypted (AES-256-GCM, PBKDF2) and the page asks for this passphrase. Without it the numbers are readable by anyone with the URL. |

Set them with `gh secret set AIRTABLE_TOKEN` and `gh secret set DASHBOARD_PASSPHRASE`, which prompt for the value.

## Refreshing from the page

The **↻ Refresh now** button at the top starts the "Refresh dashboard" job on GitHub, follows it, and reloads the page when the new data is published (usually 1–2 minutes).

It needs a GitHub fine-grained token saved in that browser: repository access *only zc-serviceability*, permission *Actions: Read and write*, nothing else. The first click asks for it. The token is kept in the browser's local storage for devnarang.github.io and sent only to api.github.com; "Forget saved token" removes it. Anyone without a token gets a link to run the job on GitHub instead (that needs write access to the repo).

## Local use

```bash
npm test
AIRTABLE_TOKEN=... node scripts/build.mjs --save-raw raw.json   # live data; raw.json is git-ignored
node scripts/build.mjs --raw raw.json --today 2026-12-16          # rebuild from a snapshot
python3 -m http.server 8080 --directory dist                      # open http://localhost:8080
```

## Changing the logic

- Field IDs and planning defaults: `scripts/config.mjs`. IDs, not names, are used, so renaming an Airtable column is safe.
- Supply, demand and alert rules: `scripts/model.mjs`. Sheet stock is Sheeting_Log minus Convertor_Transfers, with MTN_Log weights for lots not yet sheeted; Sheet_Dispatch_Tracker is not read.
- Board, ATP and promise maths: `site/engine.js` (shared by the build and the page).
