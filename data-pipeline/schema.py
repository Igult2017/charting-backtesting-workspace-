"""Phase 1 - CanonicalBar Parquet schema.

Partition path: data/{asset_class}/{symbol}/{year}/{month}/part-000.parquet
All timestamps stored as UTC epoch milliseconds (London UTC canonical).
"""

from dataclasses import dataclass
from typing import Literal

AssetClass = Literal["fx", "metal", "stock", "commodity"]

# Bitmask flags
FLAG_PARTIAL_REPAIR = 1
FLAG_SESSION_GAP = 2


@dataclass
class CanonicalBar:
    symbol: str
    asset_class: AssetClass
    ts_utc_ms: int
    bid_open: float
    bid_high: float
    bid_low: float
    bid_close: float
    ask_open: float
    ask_high: float
    ask_low: float
    ask_close: float
    volume: float
    source: str
    flags: int = 0

    def to_dict(self) -> dict:
        return {
            "symbol": self.symbol,
            "asset_class": self.asset_class,
            "ts_utc_ms": self.ts_utc_ms,
            "bid_open": self.bid_open,
            "bid_high": self.bid_high,
            "bid_low": self.bid_low,
            "bid_close": self.bid_close,
            "ask_open": self.ask_open,
            "ask_high": self.ask_high,
            "ask_low": self.ask_low,
            "ask_close": self.ask_close,
            "volume": self.volume,
            "source": self.source,
            "flags": self.flags,
        }


PARQUET_SCHEMA = [
    ("symbol", "string"),
    ("asset_class", "string"),
    ("ts_utc_ms", "int64"),
    ("bid_open", "double"),
    ("bid_high", "double"),
    ("bid_low", "double"),
    ("bid_close", "double"),
    ("ask_open", "double"),
    ("ask_high", "double"),
    ("ask_low", "double"),
    ("ask_close", "double"),
    ("volume", "double"),
    ("source", "string"),
    ("flags", "int32"),
]

SPREAD_MODES = {"fixed": 0, "variable": 1}
