"""Advertised vs. real discount.

The maths is the same as the demo app's. What real data adds is the awkward
cases the simulator never had to face, and most of the code below is about those
rather than about the arithmetic:

* a product with two snapshots taken an hour apart has no "usual" price yet, so
  it gets an explicit NOT ENOUGH DATA rather than a confident wrong answer;
* plenty of pages show no struck-through MRP at all, so there is no advertised
  discount to compare against;
* a page can show an MRP *below* the asking price. That is stored and reported,
  not treated as an error.

Deviation from the original sketch worth flagging: it read the advertised MRP
from ``snapshots[-2].mrp``. This uses the MRP on the most recent snapshot (the
one displayed next to the sale price the shopper is actually looking at), and
falls back to the most recent earlier non-null MRP when the latest page had
none. The sketch's version also crashes on a single-snapshot product.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Protocol, Sequence

from .config import settings

NOT_ENOUGH_DATA = "NOT ENOUGH DATA"
COSTS_MORE = "COSTS MORE THAN USUAL"
MRP_INFLATED = "MRP INFLATED"
PARTIALLY_INFLATED = "PARTIALLY INFLATED"
GENUINE_SALE = "GENUINE SALE"
NO_MRP_ADVERTISED = "NO MRP ADVERTISED"


class SnapshotLike(Protocol):
    price: Decimal
    mrp: Decimal | None
    captured_at: datetime


@dataclass
class VerdictResult:
    verdict: str
    headline: str
    explanation: str
    has_enough_data: bool
    sale_price: Decimal | None = None
    mrp_shown: Decimal | None = None
    stable_avg: Decimal | None = None
    advertised_discount: float | None = None
    real_discount: float | None = None
    gap: float | None = None
    snapshot_count: int = 0
    history_days: float = 0.0
    stable_window_snapshots: int = 0
    stable_window_end: datetime | None = None


def _money(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _pct(part: Decimal, whole: Decimal) -> float:
    return round(float(part / whole * 100), 1)


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _rupees(value: Decimal) -> str:
    return f"₹{_money(value):,.2f}".replace(".00", "")


def compute_verdict(
    snapshots: Sequence[SnapshotLike],
    *,
    sale_window_days: int | None = None,
    min_snapshots: int | None = None,
    min_history_days: int | None = None,
    inflated_gap: float | None = None,
    partial_gap: float | None = None,
) -> VerdictResult:
    sale_window_days = (
        settings.sale_window_days if sale_window_days is None else sale_window_days
    )
    min_snapshots = settings.min_snapshots if min_snapshots is None else min_snapshots
    min_history_days = (
        settings.min_history_days if min_history_days is None else min_history_days
    )
    inflated_gap = settings.inflated_gap if inflated_gap is None else inflated_gap
    partial_gap = settings.partial_gap if partial_gap is None else partial_gap

    ordered = sorted(snapshots, key=lambda s: _as_utc(s.captured_at))
    if not ordered:
        return VerdictResult(
            verdict=NOT_ENOUGH_DATA,
            headline="No price history yet",
            explanation=(
                "Nothing has been logged for this product. Visit its page with the "
                "extension installed to record the first snapshot."
            ),
            has_enough_data=False,
        )

    latest = ordered[-1]
    first = ordered[0]
    sale_price = Decimal(latest.price)
    latest_at = _as_utc(latest.captured_at)
    history_days = round((latest_at - _as_utc(first.captured_at)).total_seconds() / 86400, 2)

    # The MRP the shopper is being shown right now, falling back to the most
    # recent page that did show one.
    mrp_shown: Decimal | None = None
    for snap in reversed(ordered):
        if snap.mrp is not None:
            mrp_shown = Decimal(snap.mrp)
            break

    advertised_discount = (
        _pct(mrp_shown - sale_price, mrp_shown) if mrp_shown and mrp_shown > 0 else None
    )

    stable_window_end = latest_at - timedelta(days=sale_window_days)
    stable_window = [s for s in ordered if _as_utc(s.captured_at) < stable_window_end]

    base = VerdictResult(
        verdict=NOT_ENOUGH_DATA,
        headline="",
        explanation="",
        has_enough_data=False,
        sale_price=_money(sale_price),
        mrp_shown=_money(mrp_shown) if mrp_shown is not None else None,
        advertised_discount=advertised_discount,
        snapshot_count=len(ordered),
        history_days=history_days,
        stable_window_snapshots=len(stable_window),
        stable_window_end=stable_window_end,
    )

    missing = _describe_missing(
        len(ordered), history_days, len(stable_window),
        min_snapshots, min_history_days, sale_window_days,
    )
    if missing:
        base.headline = "Not enough history yet"
        base.explanation = missing
        return base

    stable_avg = sum((Decimal(s.price) for s in stable_window), Decimal(0)) / len(
        stable_window
    )
    base.stable_avg = _money(stable_avg)
    base.has_enough_data = True

    real_discount = _pct(stable_avg - sale_price, stable_avg) if stable_avg > 0 else None
    base.real_discount = real_discount

    if real_discount is None:
        base.verdict = NOT_ENOUGH_DATA
        base.has_enough_data = False
        base.headline = "Not enough history yet"
        base.explanation = "The recorded prices average zero, which is not usable."
        return base

    if advertised_discount is not None:
        base.gap = round(advertised_discount - real_discount, 1)

    if real_discount < 0:
        base.verdict = COSTS_MORE
        base.headline = f"{abs(real_discount):g}% more than its usual price"
        base.explanation = (
            f"This normally sells for about {_rupees(stable_avg)}. Today it is "
            f"{_rupees(sale_price)} — dearer than usual, whatever the banner says."
        )
        return base

    if advertised_discount is None:
        base.verdict = NO_MRP_ADVERTISED
        base.headline = f"{real_discount:g}% off its usual price"
        base.explanation = (
            f"No struck-through MRP has been recorded for this product, so there is "
            f"no advertised discount to check. Against its usual "
            f"{_rupees(stable_avg)}, today's {_rupees(sale_price)} is a "
            f"{real_discount:g}% saving."
        )
        return base

    gap = base.gap or 0.0
    if gap >= inflated_gap:
        base.verdict = MRP_INFLATED
        base.headline = f"{advertised_discount:g}% advertised, {real_discount:g}% real"
        base.explanation = (
            f"The {advertised_discount:g}% is measured against an MRP of "
            f"{_rupees(mrp_shown)}, but this product has been selling at about "
            f"{_rupees(stable_avg)}. Against that, today's price is only "
            f"{real_discount:g}% off."
        )
    elif gap >= partial_gap:
        base.verdict = PARTIALLY_INFLATED
        base.headline = f"{advertised_discount:g}% advertised, {real_discount:g}% real"
        base.explanation = (
            f"There is a genuine cut here, but not the advertised one. The usual "
            f"price is about {_rupees(stable_avg)}, not the {_rupees(mrp_shown)} "
            f"the discount is calculated from."
        )
    else:
        base.verdict = GENUINE_SALE
        base.headline = f"{real_discount:g}% genuinely off"
        base.explanation = (
            f"The advertised {advertised_discount:g}% lines up with the price "
            f"history: this has been selling at about {_rupees(stable_avg)} and is "
            f"{_rupees(sale_price)} today."
        )
    return base


def _describe_missing(
    count: int,
    history_days: float,
    stable_count: int,
    min_snapshots: int,
    min_history_days: int,
    sale_window_days: int,
) -> str | None:
    """Return a human explanation of what history is still missing, or None."""
    gaps: list[str] = []
    if count < min_snapshots:
        need = min_snapshots - count
        gaps.append(
            f"{need} more snapshot{'s' if need != 1 else ''} "
            f"({count} of {min_snapshots} so far)"
        )
    if history_days < min_history_days:
        gaps.append(
            f"a longer record ({round(history_days, 1):g} of the "
            f"{min_history_days} days needed)"
        )
    if stable_count == 0:
        gaps.append(
            f"a price recorded before the last {sale_window_days} days, to compare "
            f"today's against"
        )
    if not gaps:
        return None

    if len(gaps) == 1:
        needs = gaps[0]
    else:
        needs = ", ".join(gaps[:-1]) + " and " + gaps[-1]
    return (
        "A real discount can only be worked out against a settled price, and this "
        "product still needs " + needs + "."
    )
