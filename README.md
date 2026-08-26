# Real MRP — price history tracker

A browser extension, an API and a dashboard that record what Indian shopping
sites *actually* charge over time, so a festive-sale banner can be checked
against the product's own history rather than against an MRP the retailer
picked last week.

The judgement it exists to make:

> **MRP INFLATED** — 51.3% advertised, 2.6% real.
> The 51.3% is measured against an MRP of ₹4,000, but this product has been
> selling at about ₹2,001. Against that, today's price is only 2.6% off.

## How it fits together

```
Product page (Flipkart / Myntra / Amazon.in)
        │  content script reads price + MRP from the page the user opened
        ▼
Browser extension (Manifest V3)          extension/
        │  POST /api/price-log
        ▼
Backend API (FastAPI)                    backend/
        │  append-only writes
        ▼
Database (SQLite or Postgres)            backend/app/models.py
        │
        ▼
Dashboard (React + Vite)                 frontend/
```

Prices are collected by the user's own browser as they shop, not by a scheduled
scraper. That was a deliberate choice: no retailer's terms are broken, there is
no bot detection to fight and no IP rotation to pay for, and the products that
get tracked are the ones somebody actually cares about. The cost is that the
dataset only grows when someone visits a page, so verdicts start out as
"not enough data" and earn their way to a real answer.

## Quick start

Three terminals. Nothing needs to be configured for the default local setup.

**1. API** (Python 3.11+)

```bash
cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
python seed_demo.py                      # optional: simulated data to look at
DATABASE_URL=sqlite:///./mrp-demo.db uvicorn app.main:app --reload
```

Docs at http://localhost:8000/docs. Without `DATABASE_URL` it uses `./mrp.db`,
which is where real snapshots should go — keep the demo data separate.

**2. Dashboard**

```bash
cd frontend
npm install
npm run dev            # http://localhost:5173, proxies /api to :8000
```

**3. Extension**

Open `chrome://extensions`, turn on Developer mode, *Load unpacked*, choose the
`extension/` directory. The settings page opens on install; the defaults point
at `http://localhost:8000`. Then open any product page on Flipkart, Myntra or
Amazon.in and click the toolbar icon.

## Running it for real

A local backend means a product page opened while `uvicorn` is not running is
skipped — it retries on the next visit, but the history has gaps, and gaps are
what the verdict is computed from. To use this day to day, deploy it:

```bash
docker build -t real-mrp .          # API and dashboard in one image
docker run -p 8000:8000 -v mrp:/data -e INGEST_TOKEN=... real-mrp
```

`docs/DEPLOY.md` has the Fly.io, Render + Neon (free, no card) and Docker
Compose paths, and what to set on the extension's Settings page afterwards. **Set `INGEST_TOKEN` on anything
public** — without it, anyone who finds the URL can write into a table this
project deliberately makes impossible to edit.

## Tests

```bash
cd backend && python -m pytest        # 62 tests: API, validation, erasure, verdict logic
cd extension && npm test             # 35 tests: price parsing, per-retailer extraction, worker, erasure
cd frontend && npm run build         # type-free, but the build is the check
```

All three run on every pull request (`.github/workflows/ci.yml`), the backend on
Python 3.11 and 3.13. CI also boots the API for real — the test suite drives it
through `TestClient`, which never exercises startup against a live server — and
checks that `manifest.json` does not point at a file that no longer exists,
which would install cleanly and then fail silently. The deployment image is
built on every pull request too, so the `Dockerfile` cannot rot unnoticed.

## The verdict

`GET /api/product/{id}/verdict` compares two numbers:

- **advertised discount** — against the MRP struck through on the page today
- **real discount** — against the mean price in the *stable window*, meaning
  every snapshot older than the last `SALE_WINDOW_DAYS` (7 by default)

| Condition | Verdict |
|---|---|
| real discount < 0 | `COSTS MORE THAN USUAL` |
| advertised − real ≥ 25 | `MRP INFLATED` |
| advertised − real ≥ 12 | `PARTIALLY INFLATED` |
| otherwise | `GENUINE SALE` |
| no MRP ever recorded | `NO MRP ADVERTISED` |
| < 3 snapshots, < 14 days, or nothing before the sale window | `NOT ENOUGH DATA` |

Everything in that table is an environment variable (`INFLATED_GAP`,
`PARTIAL_GAP`, `MIN_SNAPSHOTS`, `MIN_HISTORY_DAYS`, `SALE_WINDOW_DAYS`).

`NOT ENOUGH DATA` is a first-class answer, not an error: a product logged twice
in one afternoon has no "usual price", and saying so is more useful than a
confident wrong number. The response says exactly what is still missing.

Two deliberate departures from the original spec, both in `backend/app/verdict.py`:

- The advertised MRP is read from the **latest** snapshot (the number displayed
  beside the sale price), falling back to the most recent earlier one that had
  an MRP. The spec's `snapshots[-2].mrp` skips the MRP actually on screen and
  raises `IndexError` on a single-snapshot product.
- `NO MRP ADVERTISED` was added, because plenty of pages show no struck-through
  price at all and there is then no advertised discount to compare against.

## Keeping the extension working

Retailers change their markup without notice, so extraction tries three sources
in order of durability (`extension/lib/retailers.js`):

1. **Server-embedded state and JSON-LD.** Flipkart ships
   `window.__INITIAL_STATE__` containing `"ppd":{"finalPrice":23999,"mrp":31999}`,
   and Myntra ships `window.__myx`. These survive redesigns and give exact
   numbers rather than parsed text.
2. **CSS selectors**, one array per field per retailer — fixing a broken one is
   a one-line change.
3. **Layout heuristics.** The struck-through price is the MRP; the visually
   largest rupee amount is the asking price. This is what carries a retailer
   through a redesign until the selectors are updated.

Whichever source was used is recorded with every snapshot and shown in the popup,
so a selector that has quietly started returning nothing is visible on the next
product page rather than months later in the data. The popup also names any
field it could not read at all.

**On the selectors specifically:** extraction was confirmed working against live
product pages on all three retailers on 2026-08-26. Flipkart's was checked during
development too — its class names are build hashes like `_1psv1ze93` that change
on every deploy, which is exactly why state-first extraction matters there.

That is a snapshot, not a guarantee: any of the three can change its markup
tomorrow. The popup is the early warning — it names the source each field came
from, and says plainly when a field had to be guessed from the layout or could
not be read at all. Check it occasionally rather than assuming silence means
health.

## Privacy

The extension records the product and its price. It does not record who is
shopping. In full: the retailer's product id, title, category, asking price, MRP,
the product page's address with tracking parameters stripped, a timestamp, and a
random UUID generated on install. No account details, no other pages, no
browsing history, no cookies. The install id exists so the server can rate-limit
one broken install without punishing everyone behind the same connection; it
identifies a browser profile, and clearing local data in Settings replaces it.
This is stated on the extension's own settings page, which is where a user will
actually look for it.

The install id is also the only field in the database that points at a browser
rather than a product, so erasure has somewhere concrete to bite:
`DELETE /api/install/{id}` clears it from every snapshot that carries it, and the
settings page has a button that calls it. The prices stay — a price is a fact
about a product, it is linked to nobody once the id is gone, and other people's
verdicts are computed from it. That is the one place anything writes to an
existing snapshot row, and it touches no measurement.

## Not affiliated with any retailer

Real MRP is independent: not affiliated with, endorsed by, or connected to
Flipkart, Myntra, Amazon or any brand. Every figure is an observation read from a
page someone opened, not a retailer feed, and it can be missing, stale or wrong
where a site has changed its layout. A verdict describes the numbers this tool
happens to hold — it is a prompt to look closer, not a statement of fact about a
seller. The dashboard, the settings page and `privacy.html` all say so.

Each person runs their own tracker, which is the arrangement the whole design
assumes: nobody's snapshots reach anybody else's server, and the erasure route
above is a button on the one machine that holds them.

## Decisions taken

- **Hosting.** One image serves the API and the dashboard together, so this is
  a single service: `Dockerfile` at the repo root, `fly.toml` for Fly.io,
  `docker-compose.yml` for a VPS with Postgres. `DATABASE_URL` is the only
  switch — SQLite on a volume for a solo install, Postgres for anything shared.
- **Auth.** No user accounts. The watchlist is a list of product ids in
  `localStorage` and the install id is anonymous. Writes are gated by a shared
  secret (`INGEST_TOKEN`) rather than by logging in, which is the right shape
  for something only your own browsers write to. Add sign-in when the watchlist
  needs to follow someone between devices — not before.
- **Distribution.** Side-loading today. Everything needed to publish to the
  Chrome Web Store is prepared in `store/`: listing copy, permission
  justifications, generated screenshots, a packaging script, and
  `store/SUBMISSION.md` for the process — including the one decision that has to
  be made first, which is whether the published build points at a tracker you
  host or at localhost.
- **Rate limiting** is in-process (`backend/app/ratelimit.py`), which is correct
  for one worker. Move the counters to Redis behind the same interface before
  scaling out.
- **Migrations.** `create_all` on startup. Introduce Alembic the first time the
  schema changes under live data.

## Layout

```
backend/     FastAPI app, SQLAlchemy models, verdict logic, pytest suite
  app/verdict.py     advertised vs. real discount, and the awkward cases
  seed_demo.py       simulated histories, one per verdict, for dashboard work
extension/   Manifest V3 extension, no build step
  lib/retailers.js   per-retailer extraction; the file to edit when a site changes
  tests/             jsdom tests over fixtures cut from real pages
frontend/    React dashboard: search, chart, verdict stamp, discount bars, watchlist
```
