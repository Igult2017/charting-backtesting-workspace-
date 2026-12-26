"""Phase 4 - Single-pass backtest analytics.

Computes win rate, profit factor, expectancy (R), max drawdown, MAE/MFE,
and session splits from a trade ledger. Mirrors bt-analytics (Rust) so
Python and Rust produce identical numbers for the same ledger.
"""

from dataclasses import dataclass
from enum import Enum
from typing import List, Tuple


class Session(Enum):
    TOKYO = "Tokyo"
    LONDON = "London"
    NEW_YORK = "NewYork"
    OVERLAP = "Overlap"
    OTHER = "Other"


def session_from_utc_hour(utc_hour: int) -> Session:
    if 0 <= utc_hour <= 7:
        return Session.TOKYO
    if 8 <= utc_hour <= 16:
        return Session.LONDON
    if 13 <= utc_hour <= 21:
        return Session.NEW_YORK
    if 22 <= utc_hour <= 23:
        return Session.OVERLAP
    return Session.OTHER


@dataclass
class Trade:
    id: str
    symbol: str
    side: str          # "BUY" or "SELL"
    pnl: float         # account currency
    r_multiple: float  # pnl / risk
    mae: float         # max adverse excursion (positive = adverse)
    mfe: float         # max favorable excursion (positive = favorable)
    session: Session
    close_time_ms: int


@dataclass
class Metrics:
    total_trades: int
    winning: int
    losing: int
    win_rate: float          # percent
    gross_profit: float
    gross_loss: float
    profit_factor: float
    expectancy_r: float      # average R per trade
    total_pnl: float
    max_drawdown_pct: float
    avg_mae: float
    avg_mfe: float
    session_pnl: List[Tuple[Session, float]]


def compute(trades: List[Trade]) -> Metrics:
    """Single-pass computation of all metrics."""
    total = len(trades)
    winning = losing = 0
    gross_profit = gross_loss = 0.0
    total_pnl = 0.0
    sum_r = sum_mae = sum_mfe = 0.0
    session_map: dict = {}
    peak = 0.0
    running = 0.0
    max_dd = 0.0

    for t in trades:
        total_pnl += t.pnl
        sum_r += t.r_multiple
        sum_mae += t.mae
        sum_mfe += t.mfe
        session_map[t.session] = session_map.get(t.session, 0.0) + t.pnl

        if t.pnl > 0:
            winning += 1
            gross_profit += t.pnl
        elif t.pnl < 0:
            losing += 1
            gross_loss += abs(t.pnl)

        running += t.pnl
        if running > peak:
            peak = running
        dd = (peak - running) / peak * 100.0 if peak > 0 else 0.0
        if dd > max_dd:
            max_dd = dd

    win_rate = (winning / total * 100.0) if total else 0.0
    profit_factor = (gross_profit / gross_loss) if gross_loss > 0 else 0.0
    expectancy_r = (sum_r / total) if total else 0.0
    avg_mae = (sum_mae / total) if total else 0.0
    avg_mfe = (sum_mfe / total) if total else 0.0

    session_pnl = sorted(session_map.items(), key=lambda kv: kv[1], reverse=True)

    return Metrics(
        total_trades=total,
        winning=winning,
        losing=losing,
        win_rate=win_rate,
        gross_profit=gross_profit,
        gross_loss=gross_loss,
        profit_factor=profit_factor,
        expectancy_r=expectancy_r,
        total_pnl=total_pnl,
        max_drawdown_pct=max_dd,
        avg_mae=avg_mae,
        avg_mfe=avg_mfe,
        session_pnl=session_pnl,
    )


def diff(left: Metrics, right: Metrics) -> dict:
    """Side-by-side run diff: delta of each metric between two runs."""
    return {
        "total_trades": right.total_trades - left.total_trades,
        "win_rate": right.win_rate - left.win_rate,
        "profit_factor": right.profit_factor - left.profit_factor,
        "expectancy_r": right.expectancy_r - left.expectancy_r,
        "total_pnl": right.total_pnl - left.total_pnl,
        "max_drawdown_pct": right.max_drawdown_pct - left.max_drawdown_pct,
    }
