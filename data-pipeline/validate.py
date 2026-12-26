"""Phase 1 - Ingestion validation checklist (plan section 3.2)."""

from typing import List, Tuple
from .schema import CanonicalBar


def validate(bars: List[CanonicalBar]) -> Tuple[bool, List[str]]:
    """Validate a bar list. Returns (ok, errors)."""
    errors: List[str] = []
    prev_ts = None
    for i, b in enumerate(bars):
        # Monotonic timestamps
        if prev_ts is not None and b.ts_utc_ms <= prev_ts:
            errors.append(f"bar {i}: non-monotonic ts {b.ts_utc_ms} <= {prev_ts}")
        prev_ts = b.ts_utc_ms

        # Price integrity: high >= max(open, close), low <= min(open, close)
        if b.bid_high < max(b.bid_open, b.bid_close):
            errors.append(f"bar {i}: bid_high {b.bid_high} < max(open,close)")
        if b.bid_low > min(b.bid_open, b.bid_close):
            errors.append(f"bar {i}: bid_low {b.bid_low} > min(open,close)")

        # ask >= bid
        if b.ask_open < b.bid_open or b.ask_close < b.bid_close:
            errors.append(f"bar {i}: ask < bid")

        if b.bid_high < b.bid_low:
            errors.append(f"bar {i}: high < low")

    return (len(errors) == 0, errors)


def validate_partition(path: str) -> Tuple[bool, List[str]]:
    import pyarrow.parquet as pq
    rows = pq.read_table(path).to_pylist()
    bars = [CanonicalBar(**r) for r in rows]
    return validate(bars)


# Re-export CanonicalBar for type hints in tests
from .schema import CanonicalBar  # noqa: E402
