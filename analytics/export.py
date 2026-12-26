"""Phase 4 - Export: trade ledger and equity curve to CSV / Parquet."""

import csv
import json
from datetime import datetime, timezone
from typing import List, Dict, Any

import pyarrow as pa
import pyarrow.parquet as pq


def now_utc_iso() -> str:
    return datetime.now(tz=timezone.utc).isoformat()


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
            row["close_time_utc"] = now_utc_iso()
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
            row["time_utc"] = datetime.fromtimestamp(pt.get("time_ms", 0) / 1000, tz=timezone.utc).isoformat()
            w.writerow(row)
    return path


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
        "generated_utc": now_utc_iso(),
        "run": run,
    }
    with open(path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, sort_keys=True)
    return path
