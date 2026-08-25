# Deploying the tracker

The point of deploying is that the extension never misses a page. With a local
backend, a product page opened while `uvicorn` happens not to be running is
skipped — it retries on your next visit, but the history has gaps, and gaps are
what the verdict is computed from.

One image serves both the API and the dashboard, so this is a single service.
The dashboard's requests stay on a relative `/api` path, which means no CORS
between them and no second thing to deploy.

## Before anything else: the token

The write endpoint is public unless you give it a secret. Generate one:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(32))"
```

Set it as `INGEST_TOKEN` on the server and paste the same value into the
extension's Settings. Without it, anyone who finds your URL can write junk into
an append-only table that you have deliberately made impossible to edit.

Reads stay open — the dashboard needs no secret. If that matters to you, put the
whole thing behind your reverse proxy's basic auth and add the same credentials
to the browser; nothing in the code depends on reads being anonymous.

## Option A — Fly.io (recommended for one person)

One machine, one volume, SQLite. It sleeps between snapshots and wakes on the
next request, which suits a tracker fed by one person's browsing.

```bash
fly launch --copy-config --no-deploy       # choose your own app name
fly volumes create mrp_data --size 1
fly secrets set INGEST_TOKEN="paste-the-token-here"
fly deploy
fly open                                    # the dashboard
```

`fly.toml` is committed with `app = "real-mrp"` — change it to the name you
picked, and `primary_region` to whichever region is nearest you.

Backups: `fly ssh console -C "cat /data/mrp.db" > mrp-backup.db`, or take a
volume snapshot. Do this before any upgrade that changes the schema.

## Option B — a VPS with Docker Compose and Postgres

Worth it once more than one browser is writing, or when you would rather back up
with `pg_dump` than copy a file.

```bash
git clone <your fork> && cd mrp-tracker
cp .env.example .env         # fill in INGEST_TOKEN and POSTGRES_PASSWORD
docker compose up -d
docker compose logs -f api
```

The API binds to `127.0.0.1:8000`, so put a TLS-terminating reverse proxy in
front. Caddy needs three lines:

```
mrp.example.com {
    reverse_proxy 127.0.0.1:8000
}
```

Use HTTPS. The extension will talk to plain `http` quite happily, and your
token would cross the network in clear text every time you opened a product
page.

Backups: `docker compose exec db pg_dump -U mrp mrp | gzip > mrp-$(date +%F).sql.gz`.

## Option C — Railway, Render, or anything that runs a Dockerfile

The image needs nothing unusual: build the repo root's `Dockerfile`, expose
8000, set `DATABASE_URL` and `INGEST_TOKEN`. Attach a managed Postgres and use
its connection string, replacing the `postgresql://` prefix with
`postgresql+psycopg://`. If you use the built-in SQLite instead, attach a
persistent disk at `/data` — without one, every deploy silently starts the
price history over.

## Pointing the extension at it

1. Open the extension's Settings (its icon → *Settings*).
2. **Tracker API address** — your `https://…` URL, no trailing slash.
3. **Access token** — the `INGEST_TOKEN` you generated.
4. **Dashboard address** — the same URL; the dashboard is served from it.
5. *Save*. Chrome asks for permission to send requests to that host, because
   the extension ships with access to localhost only. Accept it.

Then open a product page on Flipkart, Myntra or Amazon.in and click the
extension icon. The popup shows what it read from the page and whether the
tracker accepted it. `the tracker rejected the access token` means the token in
Settings does not match the server's.

## Once it is running

- **Narrow CORS.** `chrome://extensions` shows your unpacked extension's id.
  Set `CORS_ORIGINS=chrome-extension://<id>` and the API stops answering
  everyone else. The id changes if you remove and re-add the extension.
- **Keep one worker.** The rate limiter holds its counters in memory, so a
  second worker quietly doubles everyone's allowance. The `Dockerfile` pins
  `--workers 1`; move the counters to Redis before changing that.
- **Watch the popup, not the logs.** The self-test is what tells you a retailer
  has changed its markup. A tracker that is up and receiving nothing looks
  exactly like a tracker that is working.
- **Schema changes.** Tables are created on startup; there are no migrations
  yet. Back up before pulling a change that touches `models.py`, and add
  Alembic the first time the schema has to change under data you care about.
