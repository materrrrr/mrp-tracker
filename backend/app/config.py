"""Runtime configuration, read from the environment.

Everything has a working default so that `uvicorn app.main:app` starts with no
setup at all (SQLite file in the current directory). Point DATABASE_URL at
Postgres to switch — nothing else in the code changes.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field


def _int(name: str, default: int) -> int:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def _str(name: str, default: str | None = None) -> str | None:
    raw = os.environ.get(name)
    return raw.strip() if raw and raw.strip() else default


def _list(name: str, default: list[str]) -> list[str]:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    return [item.strip() for item in raw.split(",") if item.strip()]


@dataclass(frozen=True)
class Settings:
    # sqlite:///./mrp.db  |  postgresql+psycopg://user:pass@host/db
    database_url: str = field(
        default_factory=lambda: os.environ.get("DATABASE_URL", "sqlite:///./mrp.db")
    )

    # Browser extensions post from an extension origin (chrome-extension://...),
    # the dashboard from wherever it is served. "*" is fine for a solo install;
    # tighten it before putting this on the public internet.
    cors_origins: list[str] = field(
        default_factory=lambda: _list("CORS_ORIGINS", ["*"])
    )

    # Shared secret for the write endpoint, sent by the extension as
    # X-Ingest-Token. Unset means anyone who finds the URL can write, which is
    # fine on localhost and not fine on a public host — so a deployed instance
    # should always set it.
    ingest_token: str | None = field(default_factory=lambda: _str("INGEST_TOKEN"))

    # Directory holding the built dashboard (frontend/dist). When present it is
    # served at "/", so the API and the dashboard share an origin and there is
    # no CORS to configure.
    dashboard_dir: str | None = field(default_factory=lambda: _str("DASHBOARD_DIR"))

    # Rate limiting for POST /api/price-log, per anonymous install id and per IP.
    rate_limit_per_install_per_hour: int = field(
        default_factory=lambda: _int("RATE_LIMIT_PER_INSTALL_PER_HOUR", 240)
    )
    rate_limit_per_ip_per_hour: int = field(
        default_factory=lambda: _int("RATE_LIMIT_PER_IP_PER_HOUR", 1200)
    )

    # Verdict tuning. See app/verdict.py for what each one means.
    sale_window_days: int = field(default_factory=lambda: _int("SALE_WINDOW_DAYS", 7))
    min_snapshots: int = field(default_factory=lambda: _int("MIN_SNAPSHOTS", 3))
    min_history_days: int = field(default_factory=lambda: _int("MIN_HISTORY_DAYS", 14))
    inflated_gap: int = field(default_factory=lambda: _int("INFLATED_GAP", 25))
    partial_gap: int = field(default_factory=lambda: _int("PARTIAL_GAP", 12))


settings = Settings()
