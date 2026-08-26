# Backend — Real MRP API

FastAPI over SQLAlchemy. SQLite by default, Postgres by changing one
environment variable.

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn app.main:app --reload
python -m pytest
```

Interactive docs at `/docs`.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/price-log` | The extension pushes one snapshot |
| `GET` | `/api/products?search=&retailer=` | Search tracked products by title |
| `GET` | `/api/product/{id}` | One product's metadata |
| `GET` | `/api/product/{id}/history?days=` | Time series for the chart |
| `GET` | `/api/product/{id}/verdict` | Advertised vs. real discount |
| `GET` | `/api/product/{id}/story` | Product, series and verdict in one call |
| `GET` | `/api/lookup?retailer=&external_id=` | What the extension popup uses |
| `GET` | `/api/install/{install_id}` | What is held against one install id |
| `DELETE` | `/api/install/{install_id}` | Unlink that install's snapshots |
| `GET` | `/health` | Liveness |

### Posting a snapshot

```bash
curl -X POST http://localhost:8000/api/price-log \
  -H 'Content-Type: application/json' \
  -H 'X-Install-Id: 11111111-2222-3333-4444-555555555555' \
  -d '{
        "retailer": "flipkart",
        "external_id": "itm6f3b2a9c1d4e5",
        "title": "Cotton Kurta - Blue, Size M",
        "price": 1999,
        "mrp": 4000,
        "captured_at": "2026-08-20T09:14:00Z"
      }'
```

`retailer` must be one of `flipkart`, `myntra`, `amazon_in`. `price` is
required and positive; `mrp` is optional. `captured_at` defaults to now, and a
timestamp more than five minutes in the future is clamped — a client clock
running fast would otherwise corrupt the ordering of an append-only table
permanently.

An `mrp` **below** the price is stored rather than rejected. It is unusual, and
unusual is the data this project exists to collect.

Products are upserted on `(retailer, external_id)`; each request always appends
one row to `price_snapshots`. No measurement is ever updated or deleted, so the
history stays trustworthy even when the verdict logic changes.

### Erasure

`DELETE /api/install/{install_id}` clears the install id from every snapshot that
carries it, and is the single exception to the paragraph above — it writes to one
column of an existing row, never to a price or a timestamp.

The prices survive on purpose. A price is a fact about a product, and once the
identifier is gone it is linked to nobody; deleting the rows instead would
destroy a shared history in order to remove data that is no longer personal.
`GET` on the same path first reports the count and date range, so a caller can
see what is held before erasing it. Both require `INGEST_TOKEN` when one is set.

```bash
curl -X DELETE http://localhost:8000/api/install/11111111-2222-3333-4444-555555555555
```

The extension's settings page has a button that does this for its own install id.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | `sqlite:///./mrp.db` | A provider's `postgres://` or `postgresql://` string works as given; the driver is added for you |
| `CORS_ORIGINS` | `*` | Comma-separated. Narrow to `chrome-extension://<id>` once deployed |
| `INGEST_TOKEN` | unset | Shared secret for `POST /api/price-log`. **Set this on any public deployment** |
| `DASHBOARD_DIR` | unset | Serve a built dashboard at `/`, sharing an origin with the API |
| `RATE_LIMIT_PER_INSTALL_PER_HOUR` | `240` | Keyed on `X-Install-Id` |
| `RATE_LIMIT_PER_IP_PER_HOUR` | `1200` | Second line of defence |
| `SALE_WINDOW_DAYS` | `7` | Snapshots newer than this are "the sale" |
| `MIN_SNAPSHOTS` | `3` | Below this, the verdict is `NOT ENOUGH DATA` |
| `MIN_HISTORY_DAYS` | `14` | As above, for the span of the record |
| `INFLATED_GAP` | `25` | advertised − real, in points |
| `PARTIAL_GAP` | `12` | |

## Deployment

`docs/DEPLOY.md`. The repo root has a `Dockerfile` that builds the dashboard and
serves it alongside the API, a `fly.toml`, and a `docker-compose.yml` with
Postgres.

## Postgres

```bash
createdb mrp
DATABASE_URL=postgresql+psycopg://localhost/mrp uvicorn app.main:app
```

Tables are created on startup. The schema uses only portable types, so the two
databases behave identically — including money, which is always serialised to
two decimal places, and timestamps, which always carry an explicit `Z` even
though SQLite has no timezone type.

## Demo data

```bash
python seed_demo.py     # writes ./mrp-demo.db — never the real database
DATABASE_URL=sqlite:///./mrp-demo.db uvicorn app.main:app --reload
```

Five products, one per verdict, so the dashboard can be worked on before the
extension has collected two weeks of anything.
