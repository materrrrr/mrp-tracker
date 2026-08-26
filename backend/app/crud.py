"""Database queries.

Kept apart from the HTTP layer so the verdict/history logic can be exercised in
tests without going through FastAPI.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import NamedTuple, Sequence

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .models import PriceSnapshot, Product
from .schemas import PriceLogIn


class ProductSummary(NamedTuple):
    product: Product
    snapshot_count: int
    latest_price: Decimal | None
    latest_mrp: Decimal | None
    last_seen_at: datetime | None


class InstallSummary(NamedTuple):
    snapshot_count: int
    first_at: datetime | None
    last_at: datetime | None


def find_product(session: Session, retailer: str, external_id: str) -> Product | None:
    return session.scalar(
        select(Product).where(
            Product.retailer == retailer, Product.external_id == external_id
        )
    )


def get_product(session: Session, product_id: int) -> Product | None:
    return session.get(Product, product_id)


def upsert_product(session: Session, payload: PriceLogIn) -> tuple[Product, bool]:
    """Find or create the product for this snapshot.

    Metadata (title, category, url, image) is refreshed from the newest sighting
    — page titles get edited, and the most recent one is the most useful for
    search. Prices never live here; they only ever go into price_snapshots.
    """
    retailer = payload.retailer.value
    product = find_product(session, retailer, payload.external_id)
    created = False
    if product is None:
        product = Product(
            retailer=retailer,
            external_id=payload.external_id,
            title=payload.title,
            category=payload.category,
            url=payload.url,
            image_url=payload.image_url,
        )
        session.add(product)
        try:
            session.flush()
            created = True
        except IntegrityError:
            # Two extensions logged the same new product at the same moment.
            session.rollback()
            product = find_product(session, retailer, payload.external_id)
            if product is None:  # pragma: no cover - only on a genuine failure
                raise
    if not created:
        product.title = payload.title or product.title
        product.category = payload.category or product.category
        product.url = payload.url or product.url
        product.image_url = payload.image_url or product.image_url
        product.updated_at = func.now()
    return product, created


def add_snapshot(
    session: Session,
    product: Product,
    payload: PriceLogIn,
    install_id: str | None,
) -> PriceSnapshot:
    snapshot = PriceSnapshot(
        product_id=product.id,
        price=payload.price,
        mrp=payload.mrp,
        currency=payload.currency,
        install_id=install_id,
        captured_at=payload.captured_at,
    )
    session.add(snapshot)
    session.flush()
    return snapshot


def get_snapshots(
    session: Session,
    product_id: int,
    *,
    since: datetime | None = None,
    limit: int | None = None,
) -> list[PriceSnapshot]:
    stmt = (
        select(PriceSnapshot)
        .where(PriceSnapshot.product_id == product_id)
        .order_by(PriceSnapshot.captured_at.asc(), PriceSnapshot.id.asc())
    )
    if since is not None:
        stmt = stmt.where(PriceSnapshot.captured_at >= since)
    rows = list(session.scalars(stmt))
    if limit is not None and len(rows) > limit:
        # Keep the most recent `limit` points; the chart cares about the tail.
        rows = rows[-limit:]
    return rows


def _aggregates(session: Session, product_ids: Sequence[int]) -> dict[int, dict]:
    if not product_ids:
        return {}
    counts = session.execute(
        select(
            PriceSnapshot.product_id,
            func.count(PriceSnapshot.id),
            func.max(PriceSnapshot.captured_at),
        )
        .where(PriceSnapshot.product_id.in_(product_ids))
        .group_by(PriceSnapshot.product_id)
    ).all()

    ranked = (
        select(
            PriceSnapshot.product_id,
            PriceSnapshot.price,
            PriceSnapshot.mrp,
            func.row_number()
            .over(
                partition_by=PriceSnapshot.product_id,
                order_by=(
                    PriceSnapshot.captured_at.desc(),
                    PriceSnapshot.id.desc(),
                ),
            )
            .label("rn"),
        )
        .where(PriceSnapshot.product_id.in_(product_ids))
        .subquery()
    )
    latest = session.execute(
        select(ranked.c.product_id, ranked.c.price, ranked.c.mrp).where(ranked.c.rn == 1)
    ).all()

    out: dict[int, dict] = {
        pid: {
            "snapshot_count": count,
            "last_seen_at": last_seen,
            "latest_price": None,
            "latest_mrp": None,
        }
        for pid, count, last_seen in counts
    }
    for pid, price, mrp in latest:
        out.setdefault(pid, {"snapshot_count": 0, "last_seen_at": None})
        out[pid]["latest_price"] = price
        out[pid]["latest_mrp"] = mrp
    return out


def summarise(session: Session, products: Sequence[Product]) -> list[ProductSummary]:
    aggregates = _aggregates(session, [p.id for p in products])
    summaries = []
    for product in products:
        agg = aggregates.get(product.id, {})
        summaries.append(
            ProductSummary(
                product=product,
                snapshot_count=agg.get("snapshot_count", 0),
                latest_price=agg.get("latest_price"),
                latest_mrp=agg.get("latest_mrp"),
                last_seen_at=agg.get("last_seen_at"),
            )
        )
    return summaries


def search_products(
    session: Session,
    *,
    search: str | None = None,
    retailer: str | None = None,
    limit: int = 25,
    offset: int = 0,
) -> list[ProductSummary]:
    stmt = select(Product)
    if search:
        # Escape the LIKE wildcards so a user typing "50%" searches for "50%".
        needle = search.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        stmt = stmt.where(Product.title.ilike(f"%{needle}%", escape="\\"))
    if retailer:
        stmt = stmt.where(Product.retailer == retailer)
    stmt = stmt.order_by(Product.updated_at.desc(), Product.id.desc()).limit(limit).offset(offset)
    products = list(session.scalars(stmt))
    return summarise(session, products)


def summarise_install(session: Session, install_id: str) -> InstallSummary:
    """What this tracker holds that is linked to one install id."""
    count, first_at, last_at = session.execute(
        select(
            func.count(PriceSnapshot.id),
            func.min(PriceSnapshot.captured_at),
            func.max(PriceSnapshot.captured_at),
        ).where(PriceSnapshot.install_id == install_id)
    ).one()
    return InstallSummary(int(count or 0), first_at, last_at)


def forget_install(session: Session, install_id: str) -> int:
    """Unlink every snapshot from this install, keeping the prices themselves.

    This is the one place in the codebase that writes to an existing snapshot
    row, and it is deliberately narrow: it clears ``install_id`` and touches no
    other column. The measurements are never altered, so the append-only promise
    the verdict logic depends on still holds.

    Erasing the identifier rather than the rows is the right trade on both
    sides. A price observation is a fact about a product, not about a person —
    other people's verdicts are computed from these rows, and deleting them
    would corrupt a shared history to remove data that is not personal once it
    is unlinked. Afterwards nothing in the database associates any of it with a
    browser.

    Returns the number of snapshots unlinked.
    """
    result = session.execute(
        update(PriceSnapshot)
        .where(PriceSnapshot.install_id == install_id)
        .values(install_id=None)
    )
    return int(result.rowcount or 0)


def recent_products(session: Session, limit: int = 12) -> list[ProductSummary]:
    products = list(
        session.scalars(
            select(Product).order_by(Product.updated_at.desc(), Product.id.desc()).limit(limit)
        )
    )
    return summarise(session, products)
