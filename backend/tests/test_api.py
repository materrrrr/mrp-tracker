from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from app.main import install_limiter

NOW = datetime(2026, 8, 20, 9, 0, tzinfo=timezone.utc)


def payload(**overrides):
    body = {
        "retailer": "flipkart",
        "external_id": "itm6f3b2a9c1d4e5",
        "title": "Cotton Kurta - Blue, Size M",
        "price": 1999,
        "mrp": 4000,
        "captured_at": (NOW - timedelta(days=1)).isoformat(),
    }
    body.update(overrides)
    return body


def log(client, **overrides):
    response = client.post("/api/price-log", json=payload(**overrides),
                           headers={"X-Install-Id": "test-install"})
    assert response.status_code == 201, response.text
    return response.json()


def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_first_snapshot_creates_the_product(client):
    body = log(client)
    assert body["created_product"] is True
    assert body["product"]["retailer"] == "flipkart"
    assert body["product"]["snapshot_count"] == 1
    assert body["snapshot"]["price"] == "1999.00"


def test_second_snapshot_upserts_rather_than_duplicating(client):
    first = log(client)
    second = log(client, price=1799, title="Cotton Kurta - Blue, Size M (Updated)")
    assert second["created_product"] is False
    assert second["product"]["id"] == first["product"]["id"]
    assert second["product"]["snapshot_count"] == 2
    # Newest metadata wins for search purposes.
    assert second["product"]["title"].endswith("(Updated)")

    history = client.get(f"/api/product/{first['product']['id']}/history").json()
    assert [s["price"] for s in history["series"]] == ["1999.00", "1799.00"]


def test_same_external_id_on_another_retailer_is_a_different_product(client):
    a = log(client, retailer="flipkart")
    b = log(client, retailer="myntra")
    assert a["product"]["id"] != b["product"]["id"]


def test_snapshots_are_returned_in_capture_order(client):
    log(client, price=2000, captured_at=(NOW - timedelta(days=3)).isoformat())
    log(client, price=1500, captured_at=(NOW - timedelta(days=10)).isoformat())
    log(client, price=1800, captured_at=(NOW - timedelta(days=1)).isoformat())
    series = client.get("/api/product/1/history").json()["series"]
    assert [s["price"] for s in series] == ["1500.00", "2000.00", "1800.00"]


def test_history_days_filter(client):
    log(client, price=2000, captured_at=(NOW - timedelta(days=400)).isoformat())
    log(client, price=1800, captured_at=datetime.now(timezone.utc).isoformat())
    recent = client.get("/api/product/1/history", params={"days": 30}).json()
    assert len(recent["series"]) == 1


@pytest.mark.parametrize(
    "bad",
    [
        {"price": 0},
        {"price": -5},
        {"mrp": 0},
        {"price": "not a number"},
        {"retailer": "amazon_com"},
        {"title": ""},
        {"external_id": ""},
    ],
)
def test_invalid_payloads_are_rejected(client, bad):
    response = client.post("/api/price-log", json=payload(**bad))
    assert response.status_code == 422


def test_unknown_fields_are_rejected(client):
    response = client.post("/api/price-log", json=payload(user_email="a@b.com"))
    assert response.status_code == 422


def test_mrp_below_price_is_accepted(client):
    body = log(client, price=2000, mrp=1500)
    assert body["snapshot"]["mrp"] == "1500.00"


def test_missing_mrp_is_accepted(client):
    body = client.post("/api/price-log", json={
        "retailer": "amazon_in",
        "external_id": "B0ABCDEFG",
        "title": "Steel Water Bottle 1L",
        "price": 649,
    })
    assert body.status_code == 201
    assert body.json()["snapshot"]["mrp"] is None


def test_future_captured_at_is_clamped(client):
    far_future = (datetime.now(timezone.utc) + timedelta(days=365)).isoformat()
    body = log(client, captured_at=far_future)
    captured = datetime.fromisoformat(body["snapshot"]["captured_at"])
    assert captured <= datetime.now(timezone.utc) + timedelta(minutes=1)


def test_javascript_urls_are_not_stored(client):
    body = log(client, url="javascript:alert(1)")
    assert body["product"]["url"] is None


def test_search_by_title(client):
    log(client, external_id="itm-kurta", title="Cotton Kurta Blue")
    log(client, external_id="itm-shoes", title="Running Shoes Grey")
    results = client.get("/api/products", params={"search": "kurta"}).json()
    assert [p["title"] for p in results] == ["Cotton Kurta Blue"]
    assert results[0]["latest_price"] == "1999.00"


def test_search_wildcards_are_escaped(client):
    log(client, external_id="itm-a", title="Plain shirt")
    assert client.get("/api/products", params={"search": "%"}).json() == []


def test_search_filters_by_retailer(client):
    log(client, retailer="flipkart", external_id="a", title="Kurta")
    log(client, retailer="myntra", external_id="b", title="Kurta")
    results = client.get("/api/products", params={"retailer": "myntra"}).json()
    assert len(results) == 1 and results[0]["retailer"] == "myntra"


def test_lookup_by_retailer_and_external_id(client):
    log(client)
    story = client.get("/api/lookup", params={
        "retailer": "flipkart", "external_id": "itm6f3b2a9c1d4e5"
    }).json()
    assert story["product"]["title"].startswith("Cotton Kurta")
    assert story["verdict"]["verdict"] == "NOT ENOUGH DATA"


def test_lookup_unknown_product_is_404(client):
    response = client.get("/api/lookup", params={
        "retailer": "flipkart", "external_id": "nope"
    })
    assert response.status_code == 404


def test_unknown_product_endpoints_are_404(client):
    assert client.get("/api/product/999/history").status_code == 404
    assert client.get("/api/product/999/verdict").status_code == 404
    assert client.get("/api/product/999").status_code == 404


def test_verdict_over_real_rows(client):
    for days_ago in (40, 30, 20, 10):
        log(client, price=2000, mrp=2500,
            captured_at=(datetime.now(timezone.utc) - timedelta(days=days_ago)).isoformat())
    log(client, price=1999, mrp=4000, captured_at=datetime.now(timezone.utc).isoformat())

    verdict = client.get("/api/product/1/verdict").json()
    assert verdict["verdict"] == "MRP INFLATED"
    assert verdict["has_enough_data"] is True
    assert verdict["advertised_discount"] == 50.0
    assert verdict["stable_avg"] == "2000.00"


def test_story_bundles_product_series_and_verdict(client):
    log(client)
    story = client.get("/api/product/1/story").json()
    assert set(story) == {"product", "series", "verdict"}
    assert len(story["series"]) == 1


def test_rate_limit_per_install(client):
    original = install_limiter.limit
    install_limiter.limit = 3
    try:
        for _ in range(3):
            assert client.post("/api/price-log", json=payload(),
                               headers={"X-Install-Id": "noisy"}).status_code == 201
        blocked = client.post("/api/price-log", json=payload(),
                              headers={"X-Install-Id": "noisy"})
        assert blocked.status_code == 429
        assert "Retry-After" in blocked.headers
        # A different install is unaffected.
        assert client.post("/api/price-log", json=payload(),
                           headers={"X-Install-Id": "quiet"}).status_code == 201
    finally:
        install_limiter.limit = original


def test_timestamps_are_serialised_as_utc(client):
    # SQLite stores naive datetimes; a client must never have to guess the zone.
    log(client)
    story = client.get("/api/product/1/story").json()
    assert story["series"][0]["captured_at"].endswith("Z")
    assert story["product"]["created_at"].endswith("Z")
    assert story["product"]["last_seen_at"].endswith("Z")
    assert story["verdict"]["computed_at"].endswith("Z")


def test_captured_at_survives_the_round_trip(client):
    when = "2026-08-19T09:14:00+05:30"  # IST, as an Indian client would send
    body = log(client, captured_at=when)
    assert body["snapshot"]["captured_at"] == "2026-08-19T03:44:00Z"


def _with_token(monkeypatch, token):
    """Settings is a frozen dataclass, so swap the whole object rather than a field."""
    from dataclasses import replace

    from app import main as main_module

    monkeypatch.setattr(main_module, "settings", replace(main_module.settings, ingest_token=token))


def test_ingest_token_is_not_required_when_unset(client):
    # The localhost default: no secret configured, writes go straight through.
    assert install_limiter and client.post("/api/price-log", json=payload()).status_code == 201


def test_ingest_token_is_enforced_when_set(client, monkeypatch):
    _with_token(monkeypatch, "s3cret")

    missing = client.post("/api/price-log", json=payload())
    assert missing.status_code == 401

    wrong = client.post("/api/price-log", json=payload(),
                        headers={"X-Ingest-Token": "not-it"})
    assert wrong.status_code == 401

    right = client.post("/api/price-log", json=payload(),
                        headers={"X-Ingest-Token": "s3cret"})
    assert right.status_code == 201


def test_rejected_writes_do_not_consume_the_rate_limit(client, monkeypatch):
    _with_token(monkeypatch, "s3cret")
    original = install_limiter.limit
    install_limiter.limit = 2
    try:
        for _ in range(5):
            assert client.post("/api/price-log", json=payload(),
                               headers={"X-Install-Id": "victim"}).status_code == 401
        # The legitimate install still has its full allowance.
        assert client.post("/api/price-log", json=payload(),
                           headers={"X-Install-Id": "victim", "X-Ingest-Token": "s3cret"}
                           ).status_code == 201
    finally:
        install_limiter.limit = original


def test_reads_stay_open_when_a_token_is_configured(client, monkeypatch):
    log(client)
    _with_token(monkeypatch, "s3cret")
    # Only the write endpoint is gated; the dashboard reads without a secret.
    assert client.get("/api/products").status_code == 200
    assert client.get("/api/product/1/story").status_code == 200


# ------------------------------------------------------------------ erasure


def test_install_data_reports_what_is_held(client):
    log(client)
    log(client, external_id="itm-second", captured_at=NOW.isoformat())

    body = client.get("/api/install/test-install").json()
    assert body["install_id"] == "test-install"
    assert body["snapshot_count"] == 2
    assert body["first_snapshot_at"] == "2026-08-19T09:00:00Z"
    assert body["last_snapshot_at"] == "2026-08-20T09:00:00Z"


def test_install_data_is_empty_for_an_unknown_install(client):
    body = client.get("/api/install/never-seen-this-one").json()
    assert body["snapshot_count"] == 0
    assert body["first_snapshot_at"] is None


def test_forgetting_an_install_unlinks_its_snapshots(client, session):
    from app.models import PriceSnapshot

    log(client)
    log(client, external_id="itm-second")

    body = client.delete("/api/install/test-install").json()
    assert body["snapshots_unlinked"] == 2

    assert client.get("/api/install/test-install").json()["snapshot_count"] == 0
    # Nothing in the table points at that browser any more.
    assert session.query(PriceSnapshot).filter_by(install_id="test-install").count() == 0


def test_forgetting_an_install_keeps_the_prices(client):
    log(client)
    log(client, price=1499, captured_at=NOW.isoformat())

    before = client.get("/api/product/1/history").json()["series"]
    client.delete("/api/install/test-install")
    after = client.get("/api/product/1/history").json()["series"]

    # The measurements are untouched: only the identifier was cleared.
    assert after == before
    assert [row["price"] for row in after] == ["1999.00", "1499.00"]


def test_forgetting_leaves_other_installs_alone(client):
    log(client)
    client.post(
        "/api/price-log",
        json=payload(external_id="itm-other"),
        headers={"X-Install-Id": "someone-else"},
    )

    assert client.delete("/api/install/test-install").json()["snapshots_unlinked"] == 1
    assert client.get("/api/install/someone-else").json()["snapshot_count"] == 1


def test_forgetting_twice_is_harmless(client):
    log(client)
    assert client.delete("/api/install/test-install").json()["snapshots_unlinked"] == 1
    assert client.delete("/api/install/test-install").json()["snapshots_unlinked"] == 0


def test_erasure_needs_the_token_when_one_is_set(client, monkeypatch):
    log(client)
    _with_token(monkeypatch, "s3cret")

    assert client.delete("/api/install/test-install").status_code == 401
    assert client.get("/api/install/test-install").status_code == 401

    ok = client.delete(
        "/api/install/test-install", headers={"X-Ingest-Token": "s3cret"}
    )
    assert ok.status_code == 200
    assert ok.json()["snapshots_unlinked"] == 1


def test_a_blank_install_id_is_rejected(client):
    assert client.delete("/api/install/%20").status_code == 422
