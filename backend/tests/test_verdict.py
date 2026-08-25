from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest

from app.verdict import (
    COSTS_MORE,
    GENUINE_SALE,
    MRP_INFLATED,
    NO_MRP_ADVERTISED,
    NOT_ENOUGH_DATA,
    PARTIALLY_INFLATED,
    compute_verdict,
)

NOW = datetime(2026, 8, 20, 9, 0, tzinfo=timezone.utc)


@dataclass
class Snap:
    price: Decimal
    mrp: Decimal | None
    captured_at: datetime


def series(points):
    """points: list of (days_ago, price, mrp)."""
    return [
        Snap(Decimal(str(price)), None if mrp is None else Decimal(str(mrp)),
             NOW - timedelta(days=days_ago))
        for days_ago, price, mrp in points
    ]


def test_no_snapshots_is_not_enough_data():
    result = compute_verdict([])
    assert result.verdict == NOT_ENOUGH_DATA
    assert result.has_enough_data is False
    assert "first snapshot" in result.explanation


def test_single_snapshot_does_not_crash_and_reports_what_is_missing():
    result = compute_verdict(series([(0, 1999, 4000)]))
    assert result.verdict == NOT_ENOUGH_DATA
    assert result.snapshot_count == 1
    # The advertised discount is still computable and worth showing.
    assert result.advertised_discount == 50.0
    assert result.real_discount is None
    assert "2 more snapshots" in result.explanation


def test_history_too_short_even_with_enough_snapshots():
    result = compute_verdict(series([(5, 2000, 4000), (3, 2000, 4000), (0, 1999, 4000)]))
    assert result.verdict == NOT_ENOUGH_DATA
    assert "of the 14 days needed" in result.explanation


def test_long_history_but_nothing_before_the_sale_window():
    # Snapshots span 20 days but the first three all sit inside the last week.
    points = [(30, 2000, 4000), (3, 2000, 4000), (1, 1999, 4000), (0, 1999, 4000)]
    result = compute_verdict(points and series(points), sale_window_days=40)
    assert result.verdict == NOT_ENOUGH_DATA
    assert "a price recorded before the last 40 days" in result.explanation


def test_inflated_mrp():
    # Sold at ~2000 for a month, "50% off 4000" turns out to be 0% off.
    points = [(d, 2000, 2500) for d in (40, 30, 20, 10)] + [(0, 1999, 4000)]
    result = compute_verdict(series(points))
    assert result.verdict == MRP_INFLATED
    assert result.advertised_discount == pytest.approx(50.0)
    assert result.real_discount == pytest.approx(0.1, abs=0.1)
    assert result.gap >= 25
    assert result.stable_avg == Decimal("2000.00")
    assert result.mrp_shown == Decimal("4000.00")


def test_partially_inflated():
    # Usual 2000, now 1500 (25% real) but advertised against an MRP of 2500 (40%).
    points = [(d, 2000, 2200) for d in (40, 30, 20, 10)] + [(0, 1500, 2500)]
    result = compute_verdict(series(points))
    assert result.verdict == PARTIALLY_INFLATED
    assert 12 <= result.gap < 25


def test_genuine_sale():
    points = [(d, 2000, 2100) for d in (40, 30, 20, 10)] + [(0, 1500, 2100)]
    result = compute_verdict(series(points))
    assert result.verdict == GENUINE_SALE
    assert result.real_discount == pytest.approx(25.0)


def test_costs_more_than_usual():
    points = [(d, 1500, 2000) for d in (40, 30, 20, 10)] + [(0, 1800, 3000)]
    result = compute_verdict(series(points))
    assert result.verdict == COSTS_MORE
    assert result.real_discount < 0
    assert "dearer than usual" in result.explanation


def test_no_mrp_ever_recorded():
    points = [(d, 2000, None) for d in (40, 30, 20, 10)] + [(0, 1600, None)]
    result = compute_verdict(series(points))
    assert result.verdict == NO_MRP_ADVERTISED
    assert result.advertised_discount is None
    assert result.gap is None
    assert result.real_discount == pytest.approx(20.0)


def test_mrp_falls_back_to_the_last_page_that_showed_one():
    points = [(d, 2000, 2500) for d in (40, 30, 20, 10)] + [(0, 1999, None)]
    result = compute_verdict(series(points))
    assert result.mrp_shown == Decimal("2500.00")


def test_mrp_below_price_is_kept_not_rejected():
    points = [(d, 2000, 1800) for d in (40, 30, 20, 10)] + [(0, 2000, 1800)]
    result = compute_verdict(series(points))
    assert result.advertised_discount < 0
    assert result.has_enough_data is True


def test_snapshots_out_of_order_are_sorted():
    points = [(0, 1999, 4000)] + [(d, 2000, 2500) for d in (10, 40, 20, 30)]
    result = compute_verdict(series(points))
    assert result.verdict == MRP_INFLATED
    assert result.sale_price == Decimal("1999.00")


def test_naive_timestamps_are_treated_as_utc():
    naive = [
        Snap(Decimal("2000"), Decimal("2500"), (NOW - timedelta(days=d)).replace(tzinfo=None))
        for d in (40, 30, 20, 10)
    ]
    naive.append(Snap(Decimal("1999"), Decimal("4000"), NOW.replace(tzinfo=None)))
    result = compute_verdict(naive)
    assert result.verdict == MRP_INFLATED


def test_thresholds_are_configurable():
    points = [(d, 2000, 2200) for d in (40, 30, 20, 10)] + [(0, 1500, 2500)]
    strict = compute_verdict(series(points), inflated_gap=10, partial_gap=5)
    assert strict.verdict == MRP_INFLATED
