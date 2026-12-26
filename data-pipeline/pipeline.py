"""Phase 1 - Pipeline entry point. Generates + writes CanonicalBar Parquet."""

import sys
from datetime import datetime, timezone

from .generate import generate_history, SYMBOLS
from .writer import write_bars
from .validate import validate

INTERVAL_MS = {
    "1m": 60_000,
    "5m": 300_000,
    "15m": 900_000,
    "1H": 3_600_000,
    "4H": 14_400_000,
    "1D": 86_400_000,
    "1W": 604_800_000,
}


def run(symbol_filter: str | None = None, count: int = 500, root: str = ""):
    now_ms = int(datetime.now(tz=timezone.utc).timestamp() * 1000)
    total = 0
    for symbol, asset_class, base, digits, pip, spread in SYMBOLS:
        if symbol_filter and symbol != symbol_filter:
            continue
        interval = INTERVAL_MS["15m"]
        start_ms = now_ms - count * interval
        bars = generate_history(
            symbol=symbol,
            asset_class=asset_class,
            base=base,
            digits=digits,
            pip=pip,
            spread=spread,
            start_ts_utc_ms=start_ms,
            interval_ms=interval,
            count=count,
        )
        ok, errors = validate(bars)
        if not ok:
            print(f"{symbol}: validation FAILED")
            for e in errors[:5]:
                print("  ", e)
            continue
        written = write_bars(bars, root=root)
        total += len(bars)
        print(f"{symbol}: wrote {len(written)} partition(s), {len(bars)} bars, valid={ok}")
    print(f"Total bars written: {total}")


if __name__ == "__main__":
    sym = sys.argv[1] if len(sys.argv) > 1 else None
    run(symbol_filter=sym)
