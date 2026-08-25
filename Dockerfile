# One image, two stages: build the dashboard with Node, then serve it and the
# API from Python. The result is a single service — the dashboard's fetches stay
# on a relative /api path, so there is no CORS and no second host to deploy.

FROM node:22-slim AS dashboard

WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build


FROM python:3.13-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    DASHBOARD_DIR=/app/dashboard

WORKDIR /app

# Dependencies first, so a code change does not reinstall them.
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app ./app
COPY --from=dashboard /build/dist ./dashboard

# Snapshots live here when running on SQLite; mount a volume over it so they
# survive a redeploy. Ignored when DATABASE_URL points at Postgres.
RUN mkdir -p /data && useradd --create-home --uid 10001 mrp && chown -R mrp /data /app
USER mrp
ENV DATABASE_URL=sqlite:////data/mrp.db

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4).status == 200 else 1)"

# One worker on purpose: the rate limiter keeps its counters in memory, so a
# second worker would quietly double everyone's allowance. Move the counters to
# Redis before scaling this up.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
