"""A small in-process rate limiter for the write endpoint.

Deliberately dependency-free: it holds counters in memory, which is correct for
the single-worker deployment this project starts life as. Run more than one
worker and each gets its own allowance — that is the point at which to move the
counters into Redis, behind this same interface.
"""

from __future__ import annotations

import threading
import time
from collections import deque
from dataclasses import dataclass


@dataclass
class Decision:
    allowed: bool
    remaining: int
    retry_after: int  # seconds


class SlidingWindowLimiter:
    """`limit` events per `window_seconds`, keyed by an arbitrary string."""

    def __init__(self, limit: int, window_seconds: int = 3600) -> None:
        self.limit = limit
        self.window = window_seconds
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()
        self._last_sweep = time.monotonic()

    def check(self, key: str, *, now: float | None = None) -> Decision:
        now = time.monotonic() if now is None else now
        cutoff = now - self.window
        with self._lock:
            self._sweep(now)
            hits = self._hits.setdefault(key, deque())
            while hits and hits[0] <= cutoff:
                hits.popleft()
            if len(hits) >= self.limit:
                retry_after = max(1, int(hits[0] + self.window - now) + 1)
                return Decision(False, 0, retry_after)
            hits.append(now)
            return Decision(True, self.limit - len(hits), 0)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()

    def _sweep(self, now: float) -> None:
        """Drop keys that have gone quiet, so the dict cannot grow forever."""
        if now - self._last_sweep < self.window:
            return
        self._last_sweep = now
        cutoff = now - self.window
        for key in [k for k, v in self._hits.items() if not v or v[-1] <= cutoff]:
            del self._hits[key]
