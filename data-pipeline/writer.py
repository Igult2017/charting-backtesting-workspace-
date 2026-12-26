"""Phase 1 - Parquet writer for CanonicalBar partitions."""

import os
from datetime import datetime, timezone
from typing import List

import pyarrow as pa
import pyarrow.parquet as pq

from .schema import CanonicalBar, PARQUET_SCHEMA


def partition_path(asset_class: str, symbol: str, ts_utc_ms: int, root: str = "") -> str:
    """Return the partition directory for a bar: data/{asset_class}/{symbol}/{year}/{month}."""
    dt = datetime.fromtimestamp(ts_utc_ms / 1000, tz=timezone.utc)
    return os.path.join(
        root, "data", asset_class, symbol,
        str(dt.year), f"{dt.month:02d}",
    )


def write_bars(bars: List[CanonicalBar], root: str = "data") -> List[str]:
    """Write bars grouped by partition, return list of written file paths."""
    groups: dict[str, List[CanonicalBar]] = {}
    for bar in bars:
        path = partition_path(bar.asset_class, bar.symbol, bar.ts_utc_ms, root)
        groups.setdefault(path, []).append(bar)

    written: List[str] = []
    for path, group in groups.items():
        os.makedirs(path, exist_ok=True)
        # Sort by timestamp within the partition
        group.sort(key=lambda b: b.ts_utc_ms)
        rows = [b.to_dict() for b in group]
        table = pa.table({name: [r[name] for r in rows] for name, _ in PARQUET_SCHEMA})
        out = os.path.join(path, "part-000.parquet")
        pq.write_table(table, out)
        written.append(out)
    return written


def read_partition(path: str):
    """Read a single parquet partition into a list of CanonicalBar dicts."""
    table = pq.read_table(path)
    return table.to_pylist()
