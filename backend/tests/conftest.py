from __future__ import annotations

import os
import tempfile

import pytest

# Point the app at a throwaway SQLite file before anything imports app.config.
_tmpdir = tempfile.mkdtemp(prefix="mrp-tests-")
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_tmpdir}/test.db")

from fastapi.testclient import TestClient  # noqa: E402

from app import db as db_module  # noqa: E402
from app.main import app, install_limiter, ip_limiter  # noqa: E402
from app.models import Base  # noqa: E402


@pytest.fixture()
def client():
    Base.metadata.drop_all(bind=db_module.engine)
    Base.metadata.create_all(bind=db_module.engine)
    install_limiter.reset()
    ip_limiter.reset()
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def session():
    Base.metadata.drop_all(bind=db_module.engine)
    Base.metadata.create_all(bind=db_module.engine)
    with db_module.SessionLocal() as s:
        yield s
