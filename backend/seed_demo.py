#!/usr/bin/env python3
"""Fill a database with *simulated* price histories, one per verdict.

This exists so the dashboard can be developed before the extension has collected
two weeks of real data. It writes to a separate file by default, because mixing
invented rows into a table whose whole selling point is that it is trustworthy
would be a poor trade.

    python seed_demo.py                 # writes ./mrp-demo.db
    DATABASE_URL=... python seed_demo.py --force   # anywhere else, deliberately

Then run the API against it:

    DATABASE_URL=sqlite:///./mrp-demo.db uvicorn app.main:app --reload
"""

from __future__ import annotations

import argparse
import os
import random
import sys
from datetime import datetime, timedelta, timezone
from decimal import Decimal

DEFAULT_URL = "sqlite:///./mrp-demo.db"

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument(
    "--force",
    action="store_true",
    help="allow seeding a database other than the default demo file",
)
args = parser.parse_args()

target = os.environ.get("DATABASE_URL", DEFAULT_URL)
if target != DEFAULT_URL and not args.force:
    sys.exit(
        f"Refusing to write simulated data into {target}.\n"
        f"Re-run with --force if that is really what you want."
    )
os.environ["DATABASE_URL"] = target

from app.db import SessionLocal, init_db  # noqa: E402
from app.models import PriceSnapshot, Product  # noqa: E402

NOW = datetime.now(timezone.utc)
random.seed(20260820)


def jitter(price: float) -> Decimal:
    """Real listings wobble by a few rupees day to day; flat lines look fake."""
    return Decimal(str(round(price * random.uniform(0.995, 1.005), 2)))


PRODUCTS = [
    {
        "retailer": "flipkart",
        "external_id": "itmdemo0001",
        "title": "Cotton Kurta - Blue, Size M",
        "category": "clothing",
        "url": "https://www.flipkart.com/example-kurta/p/itmdemo0001",
        # Sat at 1,999 for months; "festive price" is the same money, against a
        # freshly doubled MRP.
        "stable_price": 1999,
        "stable_mrp": 2499,
        "sale_price": 1949,
        "sale_mrp": 4000,
    },
    {
        "retailer": "myntra",
        "external_id": "demo-2000002",
        "title": "Running Shoes - Grey, UK 8",
        "category": "footwear",
        "url": "https://www.myntra.com/shoes/example/2000002/buy",
        # A real, if smaller, cut than the banner claims.
        "stable_price": 3200,
        "stable_mrp": 3999,
        "sale_price": 2399,
        "sale_mrp": 4999,
    },
    {
        "retailer": "amazon_in",
        "external_id": "B0DEMO0003",
        "title": "Stainless Steel Water Bottle, 1L",
        "category": "kitchen",
        # Honest sale: the MRP it is discounted from is the one it has always
        # carried, and the price really did drop.
        "stable_price": 899,
        "stable_mrp": 999,
        "sale_price": 649,
        "sale_mrp": 999,
    },
    {
        "retailer": "flipkart",
        "external_id": "itmdemo0004",
        "title": "Wireless Earbuds - Black",
        "category": "electronics",
        # Quietly went up before the sale.
        "stable_price": 2199,
        "stable_mrp": 3499,
        "sale_price": 2599,
        "sale_mrp": 5999,
    },
    {
        "retailer": "amazon_in",
        "external_id": "B0DEMO0005",
        "title": "Ceramic Coffee Mug, 350ml",
        "category": "kitchen",
        # Only just started being tracked — should read NOT ENOUGH DATA.
        "stable_price": 499,
        "stable_mrp": 799,
        "sale_price": 449,
        "sale_mrp": 799,
        "days": [2, 1, 0],
    },
]


def main() -> None:
    init_db()
    with SessionLocal() as session:
        for spec in PRODUCTS:
            existing = (
                session.query(Product)
                .filter_by(retailer=spec["retailer"], external_id=spec["external_id"])
                .one_or_none()
            )
            if existing is not None:
                print(f"skip (already seeded): {spec['title']}")
                continue

            product = Product(
                retailer=spec["retailer"],
                external_id=spec["external_id"],
                title=spec["title"],
                category=spec["category"],
                url=spec.get("url"),
            )
            session.add(product)
            session.flush()

            days = spec.get("days", [58, 51, 44, 37, 30, 23, 16, 9, 2, 0])
            for offset in days:
                on_sale = offset <= 1
                session.add(
                    PriceSnapshot(
                        product_id=product.id,
                        price=(
                            Decimal(str(spec["sale_price"]))
                            if on_sale
                            else jitter(spec["stable_price"])
                        ),
                        mrp=Decimal(
                            str(spec["sale_mrp"] if on_sale else spec["stable_mrp"])
                        ),
                        captured_at=NOW - timedelta(days=offset, hours=offset % 5),
                        install_id="demo-seed",
                    )
                )
            print(f"seeded {len(days):2d} snapshots for {spec['title']}")
        session.commit()
    print(f"\nDone. Run:  DATABASE_URL={target} uvicorn app.main:app --reload")


if __name__ == "__main__":
    main()
