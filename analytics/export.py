"""Phase 4 - Export: trade ledger and equity curve to CSV / Parquet.
Also CSV import for user-provided market data.
"""

import csv
import json
from datetime import datetime, timezone
from typing import List, Dict, Any

import pyarrow as pa
import pyarrow.parquet as pq


def utc_iso_from_ms(ts_ms: int) -> str:
    """Convert epoch milliseconds to ISO UTC string."""
    return datetime.fromtimestamp(ts_ms / 1000, tz=timezone.utc).isoformat()


def export_trades_csv(trades: List[Dict[str, Any]], path: str) -> str:
    """Write trade ledger to CSV. Returns path."""
    fields = [
        "id", "symbol", "side", "entry", "exit", "pnl", "r_multiple",
        "mae", "mfe", "session", "close_time_ms", "close_time_utc",
    ]
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        for t in trades:
            row = {k: t.get(k, "") for k in fields}
            # Use the trade's actual close time, not "now"
            if t.get("close_time_ms"):
                row["close_time_utc"] = utc_iso_from_ms(int(t["close_time_ms"]))
            else:
                row["close_time_utc"] = ""
            w.writerow(row)
    return path


def export_equity_csv(equity_curve: List[Dict[str, Any]], path: str) -> str:
    """Write equity curve (time_ms, equity, balance, drawdown_pct) to CSV."""
    fields = ["time_ms", "time_utc", "equity", "balance", "drawdown_pct"]
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        for pt in equity_curve:
            row = {k: pt.get(k, "") for k in fields}
            if pt.get("time_ms"):
                row["time_utc"] = utc_iso_from_ms(int(pt["time_ms"]))
            else:
                row["time_utc"] = ""
            w.writerow(row)
    return path


def import_csv_bars(path: str) -> List[Dict[str, Any]]:
    """Import bars from CSV: time_ms,open,high,low,close,volume header."""
    bars: List[Dict[str, Any]] = []
    with open(path, newline="", encoding="utf-8") as f:
        r = csv.DictReader(f)
        for row in r:
            bars.append({
                "time_ms": int(row["time_ms"]),
                "open": float(row["open"]),
                "high": float(row["high"]),
                "low": float(row["low"]),
                "close": float(row["close"]),
                "volume": float(row["volume"]),
            })
    bars.sort(key=lambda b: b["time_ms"])
    return bars


def export_trades_parquet(trades: List[Dict[str, Any]], path: str) -> str:
    """Write trade ledger to Parquet. Returns path."""
    if not trades:
        trades = [{}]
    table = pa.table({k: [t.get(k) for t in trades] for k in trades[0].keys()})
    pq.write_table(table, path)
    return path


def export_manifest(run: Dict[str, Any], path: str) -> str:
    """Write an immutable run manifest (JSON) - deterministic & reproducible."""
    manifest = {
        "generated_utc": utc_iso_from_ms(int(datetime.now(tz=timezone.utc).timestamp() * 1000)),
        "run": run,
    }
    with open(path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, sort_keys=True)
    return path
