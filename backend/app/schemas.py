"""Request/response models.

Validation rules worth knowing:

* ``price`` must be a positive number. ``mrp`` may be absent (plenty of pages
  show no struck-through price) but must be positive when present.
* ``mrp < price`` is *not* rejected. It is unusual, and unusual is exactly the
  data this project exists to collect, so it is stored and flagged rather than
  dropped.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from enum import Enum
from typing import Annotated

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    PlainSerializer,
    field_validator,
    model_validator,
)

# A price above this is almost certainly a parse error (a phone number, a pincode
# glued to a price, a selector that grabbed the wrong node).
MAX_REASONABLE_PRICE = Decimal("100000000")


class Retailer(str, Enum):
    flipkart = "flipkart"
    myntra = "myntra"
    amazon_in = "amazon_in"


PositivePrice = Annotated[Decimal, Field(gt=0, le=MAX_REASONABLE_PRICE)]


def _serialise_money(value: Decimal | None) -> str | None:
    """Always two decimal places, whichever database the value came from.

    SQLite hands back what was written; Postgres NUMERIC(12,2) pads. Clients
    should not have to cope with both.
    """
    if value is None:
        return None
    return str(Decimal(value).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


Money = Annotated[Decimal, PlainSerializer(_serialise_money, return_type=str | None)]


def _serialise_utc(value: datetime | None) -> str | None:
    """Always emit an explicit UTC offset.

    SQLite has no timezone type, so values come back naive even though they were
    written as UTC. Without this the dashboard would read them as local time and
    silently shift every point on the chart by the reader's offset.
    """
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


UtcDateTime = Annotated[datetime, PlainSerializer(_serialise_utc, return_type=str | None)]


class PriceLogIn(BaseModel):
    """One snapshot pushed by the extension."""

    model_config = ConfigDict(extra="forbid")

    retailer: Retailer
    external_id: str = Field(min_length=1, max_length=128)
    title: str = Field(min_length=1, max_length=500)
    price: PositivePrice
    mrp: PositivePrice | None = None
    currency: str = Field(default="INR", min_length=3, max_length=3)
    category: str | None = Field(default=None, max_length=200)
    url: str | None = Field(default=None, max_length=2000)
    image_url: str | None = Field(default=None, max_length=2000)
    captured_at: datetime | None = None

    @field_validator("external_id", "title", "category", "url", "image_url")
    @classmethod
    def _strip(cls, value: str | None) -> str | None:
        return value.strip() if isinstance(value, str) else value

    @field_validator("currency")
    @classmethod
    def _upper(cls, value: str) -> str:
        return value.upper()

    @field_validator("url", "image_url")
    @classmethod
    def _http_only(cls, value: str | None) -> str | None:
        # These get rendered as links in the dashboard, so keep javascript: and
        # data: URLs out of the database entirely.
        if value and not value.lower().startswith(("http://", "https://")):
            return None
        return value

    @model_validator(mode="after")
    def _normalise_captured_at(self) -> "PriceLogIn":
        now = datetime.now(timezone.utc)
        captured = self.captured_at or now
        if captured.tzinfo is None:
            captured = captured.replace(tzinfo=timezone.utc)
        captured = captured.astimezone(timezone.utc)
        # A client clock running fast would otherwise poison the ordering of an
        # append-only table forever. Tolerate small skew, clamp the rest.
        if captured > now + timedelta(minutes=5):
            captured = now
        object.__setattr__(self, "captured_at", captured)
        return self


class SnapshotOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    price: Money
    mrp: Money | None
    currency: str
    captured_at: UtcDateTime


class ProductOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    retailer: Retailer
    external_id: str
    title: str
    category: str | None
    url: str | None
    image_url: str | None
    created_at: UtcDateTime
    snapshot_count: int | None = None
    latest_price: Money | None = None
    latest_mrp: Money | None = None
    last_seen_at: UtcDateTime | None = None


class PriceLogOut(BaseModel):
    product: ProductOut
    snapshot: SnapshotOut
    created_product: bool


class HistoryOut(BaseModel):
    product: ProductOut
    series: list[SnapshotOut]


class VerdictOut(BaseModel):
    product_id: int
    verdict: str
    headline: str
    explanation: str
    has_enough_data: bool
    sale_price: Money | None = None
    mrp_shown: Money | None = None
    stable_avg: Money | None = None
    advertised_discount: float | None = None
    real_discount: float | None = None
    gap: float | None = None
    snapshot_count: int = 0
    history_days: float = 0.0
    stable_window_snapshots: int = 0
    stable_window_end: UtcDateTime | None = None
    computed_at: UtcDateTime


class ProductStoryOut(BaseModel):
    """Everything the dashboard needs for one product, in a single round trip."""

    product: ProductOut
    series: list[SnapshotOut]
    verdict: VerdictOut


class InstallDataOut(BaseModel):
    """Everything the tracker holds that is linked to one install id.

    Deliberately short, because there is deliberately little: the install id is
    stamped on snapshots for rate limiting and nothing else is keyed by it.
    """

    install_id: str
    snapshot_count: int
    first_snapshot_at: UtcDateTime | None = None
    last_snapshot_at: UtcDateTime | None = None


class InstallForgottenOut(BaseModel):
    install_id: str
    snapshots_unlinked: int
    detail: str
