"""Phase 1 - Seeded synthetic market-data generator for the pipeline."""

import math
from typing import List

from .schema import CanonicalBar, AssetClass, FLAG_SESSION_GAP


def _seeded_random(seed: int) -> float:
    x = math.sin(seed) * 10000.0
    return x - math.floor(x)


def generate_history(
    symbol: str,
    asset_class: AssetClass,
    base: float,
    digits: int,
    pip: float,
    spread: float,
    start_ts_utc_ms: int,
    interval_ms: int,
    count: int,
    source: str = "synthetic",
) -> List[CanonicalBar]:
    """Generate deterministic synthetic bid/ask candle history.

    No Math.random / Date.now - fully reproducible from seed.
    """
    seed_base = sum(ord(c) for c in symbol) * 13
    price = base * (0.985 + _seeded_random(seed_base) * 0.03)
    bars: List[CanonicalBar] = []

    for i in range(count):
        ts = start_ts_utc_ms + i * interval_ms
        r1 = _seeded_random(seed_base + i * 7 + 1)
        r2 = _seeded_random(seed_base + i * 7 + 2)
        r3 = _seeded_random(seed_base + i * 7 + 3)

        step = pip * 2.2
        delta = (r1 - 0.495) * step
        bid_open = round(price, digits)
        bid_close = round(bid_open + delta, digits)
        bid_high = round(max(bid_open, bid_close) + r2 * pip, digits)
        bid_low = round(min(bid_open, bid_close) - r3 * pip, digits)

        ask_open = round(bid_open + spread, digits)
        ask_close = round(bid_close + spread, digits)
        ask_high = round(bid_high + spread, digits)
        ask_low = round(bid_low + spread, digits)

        volume = round(500 + _seeded_random(seed_base + i * 7 + 4) * 4500, 2)

        flags = 0
        # Tag weekend/session gaps as session gaps (heuristic: large time jump)
        if i > 0 and (ts - (start_ts_utc_ms + (i - 1) * interval_ms)) > interval_ms * 2:
            flags |= FLAG_SESSION_GAP

        bars.append(CanonicalBar(
            symbol=symbol,
            asset_class=asset_class,
            ts_utc_ms=ts,
            bid_open=bid_open,
            bid_high=bid_high,
            bid_low=bid_low,
            bid_close=bid_close,
            ask_open=ask_open,
            ask_high=ask_high,
            ask_low=ask_low,
            ask_close=ask_close,
            volume=volume,
            source=source,
            flags=flags,
        ))
        price = bid_close
    return bars


SYMBOLS = [
    ("EURUSD", "fx", 1.08420, 5, 0.0001, 0.00012),
    ("GBPUSD", "fx", 1.26840, 5, 0.0001, 0.00015),
    ("XAUUSD", "metal", 2642.50, 2, 0.1, 0.32),
    ("NAS100", "stock", 21480.25, 2, 1.0, 1.5),
    ("BTCUSD", "commodity", 96420.00, 2, 1.0, 18.0),
]
