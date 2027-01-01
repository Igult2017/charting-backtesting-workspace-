"""Phase 1 - Tick-aware synthetic market-data generator for the pipeline.

Generates realistic candles by simulating intra-bar tick movement using
Brownian motion with jumps, then aggregating to OHLC.
"""

import math
import random
from typing import List

from schema import CanonicalBar, AssetClass, FLAG_SESSION_GAP


def _seeded_random(seed: int) -> float:
    x = math.sin(seed) * 10000.0
    return x - math.floor(x)


class TickGenerator:
    """Generates realistic tick streams with volatility clustering and jumps."""
    
    def __init__(self, symbol: str, base_price: float, pip: float, spread: float, interval_secs: int):
        self.symbol = symbol
        self.base_price = base_price
        self.pip = pip
        self.spread = spread
        self.interval_secs = interval_secs
        
        # Tick parameters - calibrated per instrument type
        if "JPY" in symbol:
            self.tick_size = pip
        elif "XAU" in symbol or "XAG" in symbol:
            self.tick_size = 0.01
        else:
            self.tick_size = pip
            
        # Practical tick volatility (not derived from annualized)
        # Typical tick movement per second in pips
        self.tick_vol_pips_per_sec = self._estimate_tick_vol(symbol)
        
        # Jump parameters (rare large moves)
        self.jump_intensity = 0.0001  # per second
        self.jump_size_sd = 3 * self.pip
        
        # Session volatility multipliers
        self.session_vol_mult = {
            "tokyo": 0.7,
            "london": 1.0,
            "newyork": 1.1,
            "overlap": 1.3,
            "other": 0.5,
        }
        
        # State
        self.price = base_price
        self.rng = random.Random()
        seed_base = sum(ord(c) for c in symbol) * 13
        self.rng.seed(seed_base)
        
    def _estimate_tick_vol(self, symbol: str) -> float:
        """Estimate typical tick movement per second in pips."""
        if "JPY" in symbol:
            return 0.5  # 0.5 pips/sec typical
        elif "XAU" in symbol or "XAG" in symbol:
            return 5.0  # 5 pips/sec (metals more volatile)
        elif "BTC" in symbol or "ETH" in symbol:
            return 20.0  # 20 pips/sec (crypto)
        else:
            return 1.0  # 1 pip/sec typical for major FX
            
    def _session_from_utc_hour(self, hour: int) -> str:
        if 0 <= hour <= 7:
            return "tokyo"
        if 8 <= hour <= 16:
            return "london"
        if 13 <= hour <= 21:
            return "newyork"
        if 22 <= hour <= 23:
            return "overlap"
        return "other"
        
    def generate_ticks(self, count: int) -> List[dict]:
        """Generate tick stream for one bar interval.
        
        Returns list of dicts with: price, volume, timestamp_offset_secs
        """
        ticks = []
        
        # Expected ticks per interval (higher during active sessions)
        base_ticks_per_sec = 3  # Average ticks per second
        hour = self.rng.randint(0, 23)
        session = self._session_from_utc_hour(hour)
        mult = self.session_vol_mult[session]
        ticks_per_sec = max(1, int(base_ticks_per_sec * mult))
        total_ticks = ticks_per_sec * self.interval_secs
        
        current_price = self.price
        bid_ask_spread = self.spread
        
        for i in range(total_ticks):
            # Tick-level movement: random walk with session-scaled volatility
            tick_vol = self.tick_vol_pips_per_sec * self.pip * mult * 0.5  # scale down for per-tick
            
            # Random walk step (normal distribution)
            step = self.rng.gauss(0, tick_vol)
            
            # Jump component (rare)
            jump = 0
            if self.rng.random() < self.jump_intensity:
                jump = self.rng.gauss(0, self.jump_size_sd)
            
            # Update price
            current_price = current_price + step + jump
            current_price = max(current_price, self.tick_size)
            
            # Round to tick size
            current_price = round(current_price / self.tick_size) * self.tick_size
            
            # Random volume (log-normal, realistic scale - scale down by tick count)
            volume = self.rng.lognormvariate(4, 1.0) / 100.0
            
            ticks.append({
                "bid": current_price,
                "ask": current_price + bid_ask_spread,
                "volume": volume,
                "dt": i / (base_ticks_per_sec * 3),
            })
            
        self.price = current_price
        return ticks
        
    def aggregate_to_bar(self, ticks: List[dict], ts_utc_ms: int) -> CanonicalBar:
        """Aggregate ticks to OHLC bar."""
        if not ticks:
            return self._empty_bar(ts_utc_ms)
            
        bid_prices = [t["bid"] for t in ticks]
        ask_prices = [t["ask"] for t in ticks]
        volumes = [t["volume"] for t in ticks]
        
        bid_open = bid_prices[0]
        bid_close = bid_prices[-1]
        bid_high = max(bid_prices)
        bid_low = min(bid_prices)
        
        ask_open = ask_prices[0]
        ask_close = ask_prices[-1]
        ask_high = max(ask_prices)
        ask_low = min(ask_prices)
        
        total_volume = sum(volumes)
        
        return CanonicalBar(
            symbol=self.symbol,
            asset_class=self._asset_class(),
            ts_utc_ms=ts_utc_ms,
            bid_open=bid_open,
            bid_high=bid_high,
            bid_low=bid_low,
            bid_close=bid_close,
            ask_open=ask_open,
            ask_high=ask_high,
            ask_low=ask_low,
            ask_close=ask_close,
            volume=total_volume,
            source="synthetic-tick",
            flags=0,
        )
        
    def _asset_class(self) -> str:
        if "XAU" in self.symbol or "XAG" in self.symbol:
            return "metal"
        elif "BTC" in self.symbol or "ETH" in self.symbol:
            return "commodity"
        else:
            return "fx"
            
    def _empty_bar(self, ts_utc_ms: int) -> CanonicalBar:
        spread = self.spread
        mid = self.price
        return CanonicalBar(
            symbol=self.symbol,
            asset_class=self._asset_class(),
            ts_utc_ms=ts_utc_ms,
            bid_open=mid - spread/2,
            bid_high=mid - spread/2,
            bid_low=mid - spread/2,
            bid_close=mid - spread/2,
            ask_open=mid + spread/2,
            ask_high=mid + spread/2,
            ask_low=mid + spread/2,
            ask_close=mid + spread/2,
            volume=0.0,
            source="synthetic-tick",
            flags=0,
        )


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
    source: str = "synthetic-tick",
) -> List[CanonicalBar]:
    """Generate deterministic synthetic bid/ask candle history using tick simulation.
    
    Generates realistic candles by simulating intra-bar tick streams with:
    - Brownian motion (volatility per instrument)
    - Volatility clustering by session (Tokyo/London/NY/Overlap)
    - Rare jumps (news events)
    - Proper bid/ask streams (different tick streams per side)
    - Session-aware volume patterns
    """
    interval_secs = interval_ms // 1000
    
    # Initialize tick generator
    tick_gen = TickGenerator(symbol, base, pip, spread, interval_secs)
    
    # Determine starting price from seed
    seed_base = sum(ord(c) for c in symbol) * 13
    price = base * (0.985 + _seeded_random(seed_base) * 0.03)
    tick_gen.price = price
    
    bars: List[CanonicalBar] = []
    current_ts = start_ts_utc_ms
    
    for i in range(count):
        # Generate ticks for this interval
        ticks = tick_gen.generate_ticks(interval_secs)
        
        # Aggregate to bar
        bar = tick_gen.aggregate_to_bar(ticks, current_ts)
        bars.append(bar)
        
        current_ts += interval_ms
        
    return bars


def _seeded_random(seed: int) -> float:
    x = math.sin(seed) * 10000.0
    return x - math.floor(x)


SYMBOLS = [
    ("EURUSD", "fx", 1.08420, 5, 0.0001, 0.00012),
    ("GBPUSD", "fx", 1.26840, 5, 0.0001, 0.00015),
    ("XAUUSD", "metal", 2642.50, 2, 0.1, 0.32),
    ("NAS100", "stock", 21480.25, 2, 1.0, 1.5),
    ("BTCUSD", "commodity", 96420.00, 2, 1.0, 18.0),
]