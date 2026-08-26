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

## Option A — Render + Neon: free, and no card

Both have a permanent free tier that does not ask for a payment method
(checked 2026-08-26; these terms change, so confirm before relying on it). The
trade is that the web service sleeps.

**1. Make the database first — Neon.**

- Sign up at [neon.com](https://neon.com) with GitHub or email.
- Create a project. Any name; pick the region nearest you.
- On the dashboard, copy the **connection string**. It looks like:
  `postgresql://user:pass@ep-something-123.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`
- Paste it somewhere safe. Copy it exactly, including `?sslmode=require` — Neon
  refuses connections without TLS, and dropping the query string turns into a
  confusing certificate error rather than a clear one.

You do **not** need to change `postgresql://` to anything. The app rewrites the
scheme itself (`app/config.py`, `normalise_database_url`).

**2. Make the web service — Render.**

- Sign up at [render.com](https://render.com) with your GitHub account.
- **New → Web Service**, and pick your `mrp-tracker` repository.
- Render reads `render.yaml` from the repo, so runtime, health check and plan
  are already set. Confirm **Instance Type: Free**.
- Under Environment, set **`DATABASE_URL`** to the Neon string from step 1.
  `INGEST_TOKEN` is generated for you — open the Environment tab after the first
  deploy and copy its value.
- **Create Web Service.** The first build takes several minutes; it is building
  the Docker image, dashboard and all.

**3. Check it.**

Your URL is `https://<service-name>.onrender.com`.

- `https://<your-service>.onrender.com/health` → `{"status":"ok"}`
- `https://<your-service>.onrender.com/` → the dashboard, empty
- `https://<your-service>.onrender.com/privacy.html` → the privacy policy

**4. Point the extension at it.**

Extension icon → Settings:
- **Tracker API address**: your `https://…onrender.com` URL, no trailing slash
- **Access token**: the generated `INGEST_TOKEN` from Render
- **Dashboard address**: the same URL
- Save, and accept Chrome's permission prompt for that host.

### What sleeping actually means for you

The free service spins down after 15 minutes of no traffic, and takes about a
minute to wake. So the first product page you open after a quiet afternoon will
probably fail to record.

That is less bad than it sounds, by design: a failed snapshot is **not** marked
as seen, so it retries on your next visit rather than being lost for six hours.
You lose the occasional first-visit-of-the-day reading, not the history.

If it bothers you, opening the dashboard before you start shopping wakes the
service. Do not set up an external pinger to keep it awake — that burns your 750
free instance-hours a month on nothing, and the hours are what the free tier
actually meters.

### Backups

Neon's free plan is 0.5 GB, which is far more than this project will produce,
and it keeps your data while idle rather than deleting it. Still worth a copy
now and then:

```bash
pg_dump "postgresql://…your Neon string…" | gzip > mrp-$(date +%F).sql.gz
```

## Option B — Fly.io: fewest steps, but asks for a card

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

## Option C — a VPS with Docker Compose and Postgres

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

## Option D — Railway, or anything else that runs a Dockerfile

The image needs nothing unusual: build the repo root's `Dockerfile`, expose
8000, set `DATABASE_URL` and `INGEST_TOKEN`. Attach a managed Postgres and paste
its connection string as-is — the app adds the driver to the scheme itself. If
you use the built-in SQLite instead, attach a persistent disk at `/data`;
without one, every deploy silently starts the price history over.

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
- **If anyone but you writes to it**, you are holding data about other people,
  and the arrangement this project assumes — one tracker per person — stops
  applying. The extension's settings page can already erase a browser's link to
  its snapshots (`DELETE /api/install/{id}`), but consent, a contact to complain
  to, and a retention decision are yours to add. Much simpler to have each person
  run their own.
- **Watch the popup, not the logs.** The self-test is what tells you a retailer
  has changed its markup. A tracker that is up and receiving nothing looks
  exactly like a tracker that is working.
- **Schema changes.** Tables are created on startup; there are no migrations
  yet. Back up before pulling a change that touches `models.py`, and add
  Alembic the first time the schema has to change under data you care about.

