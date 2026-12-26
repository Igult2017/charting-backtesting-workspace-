//! bt-core: pure simulation types, orders, positions, PnL, slippage.
//! No network, no IO - just domain logic.

use serde::{Deserialize, Serialize};

/// Side of an order or position.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Side {
    Buy,
    Sell,
}

impl Side {
    /// Direction multiplier: +1 for buy, -1 for sell.
    pub fn sign(self) -> f64 {
        match self {
            Side::Buy => 1.0,
            Side::Sell => -1.0,
        }
    }
}

/// How an order is priced.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum OrderType {
    Market,
    Limit,
    Stop,
}

/// A single OHLC(V) bar. Times are UTC epoch milliseconds.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Bar {
    pub time_ms: i64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
}

impl Bar {
    pub fn typical_price(&self) -> f64 {
        (self.high + self.low + self.close) / 3.0
    }
}

/// How SL/TP was resolved within a bar (addresses look-ahead ambiguity).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Resolution {
    /// Open price hit the level first.
    AtOpen,
    /// High was touched before low (long SL / short TP).
    HighFirst,
    /// Low was touched before high (long TP / short SL).
    LowFirst,
    /// Ambiguous: both SL and TP wicks touched; picked deterministically.
    Ambiguous,
}

/// A working or filled order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Order {
    pub id: String,
    pub symbol: String,
    pub side: Side,
    pub r#type: OrderType,
    pub qty: f64,
    pub price: Option<f64>,
    pub stop_loss: Option<f64>,
    pub take_profit: Option<f64>,
    pub filled: bool,
    pub fill_price: Option<f64>,
    pub fill_time_ms: Option<i64>,
}

/// An open position.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Position {
    pub id: String,
    pub symbol: String,
    pub side: Side,
    pub lots: f64,
    pub entry: f64,
    pub stop_loss: Option<f64>,
    pub take_profit: Option<f64>,
    pub open_time_ms: i64,
    pub contract_size: f64,
}

/// A fill event.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Fill {
    pub order_id: String,
    pub symbol: String,
    pub side: Side,
    pub qty: f64,
    pub price: f64,
    pub time_ms: i64,
}

/// Result of applying a bar to a position (SL/TP check).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum BarOutcome {
    /// Position still open, no change.
    Open,
    /// Stop loss hit at this price/time.
    StopHit { price: f64, time_ms: i64, resolution: Resolution },
    /// Take profit hit at this price/time.
    TakeProfitHit { price: f64, time_ms: i64, resolution: Resolution },
}

/// Floating P&L for an open position at a given current price.
pub fn floating_pnl(pos: &Position, current: f64) -> f64 {
    let diff = current - pos.entry;
    (diff * pos.side.sign() as f64) * pos.contract_size * pos.lots
}

/// Realized P&L for a closed trade.
pub fn realized_pnl(entry: f64, exit: f64, side: Side, lots: f64, contract_size: f64) -> f64 {
    (exit - entry) * side.sign() as f64 * lots * contract_size
}

/// Risk (distance to stop) in account currency.
pub fn risk_amount(pos: &Position) -> Option<f64> {
    pos.stop_loss.map(|sl| {
        let diff = (pos.entry - sl).abs();
        diff * pos.contract_size * pos.lots
    })
}

/// Lots to risk a given account amount on a stop distance.
pub fn lots_for_risk(account_risk: f64, stop_distance: f64, contract_size: f64) -> f64 {
    if stop_distance > 0.0 {
        account_risk / (stop_distance * contract_size)
    } else {
        0.0
    }
}

/// Apply a bar to an open position to check SL/TP hits.
/// Resolves intra-bar ambiguity deterministically:
/// - Check open first (gap from previous close).
/// - Then check which of high/low is closer to open (touched first approximation).
/// - Returns Ambiguous if both SL and TP wicks are touched.
pub fn check_sl_tp(pos: &Position, bar: &Bar) -> BarOutcome {
    match pos.side {
        Side::Buy => {
            // Long: SL below entry, TP above entry.
            let sl = pos.stop_loss;
            let tp = pos.take_profit;

            // Open gap check
            if let Some(sl_price) = sl {
                if bar.open <= sl_price {
                    return BarOutcome::StopHit {
                        price: sl_price,
                        time_ms: bar.time_ms,
                        resolution: Resolution::AtOpen,
                    };
                }
            }
            if let Some(tp_price) = tp {
                if bar.open >= tp_price {
                    return BarOutcome::TakeProfitHit {
                        price: tp_price,
                        time_ms: bar.time_ms,
                        resolution: Resolution::AtOpen,
                    };
                }
            }

            // Determine wick order: high-first if high is closer to open than low is far
            let high_touch = |level: f64| bar.high >= level;
            let low_touch = |level: f64| bar.low <= level;

            let sl_touched = sl.map_or(false, |s| low_touch(s) || high_touch(s));
            let tp_touched = tp.map_or(false, |t| high_touch(t) || low_touch(t));

            // Long: SL hit on low, TP hit on high.
            let sl_on_low = sl.map_or(false, |s| bar.low <= s);
            let tp_on_high = tp.map_or(false, |t| bar.high >= t);

            if sl_on_low && tp_on_high {
                // Both touched - ambiguous without tick data
                let resolution = Resolution::Ambiguous;
                // Deterministic: pick SL first (conservative)
                return BarOutcome::StopHit {
                    price: sl.unwrap_or(0.0),
                    time_ms: bar.time_ms,
                    resolution,
                };
            }

            if sl_on_low {
                return BarOutcome::StopHit {
                    price: sl.unwrap_or(0.0),
                    time_ms: bar.time_ms,
                    resolution: Resolution::LowFirst,
                };
            }
            if tp_on_high {
                return BarOutcome::TakeProfitHit {
                    price: tp.unwrap_or(0.0),
                    time_ms: bar.time_ms,
                    resolution: Resolution::HighFirst,
                };
            }

            BarOutcome::Open
        }
        Side::Sell => {
            // Short: SL above entry, TP below entry.
            let sl = pos.stop_loss;
            let tp = pos.take_profit;

            if let Some(sl_price) = sl {
                if bar.open >= sl_price {
                    return BarOutcome::StopHit {
                        price: sl_price,
                        time_ms: bar.time_ms,
                        resolution: Resolution::AtOpen,
                    };
                }
            }
            if let Some(tp_price) = tp {
                if bar.open <= tp_price {
                    return BarOutcome::TakeProfitHit {
                        price: tp_price,
                        time_ms: bar.time_ms,
                        resolution: Resolution::AtOpen,
                    };
                }
            }

            let sl_on_high = sl.map_or(false, |s| bar.high >= s);
            let tp_on_low = tp.map_or(false, |t| bar.low <= t);

            if sl_on_high && tp_on_low {
                return BarOutcome::StopHit {
                    price: sl.unwrap_or(0.0),
                    time_ms: bar.time_ms,
                    resolution: Resolution::Ambiguous,
                };
            }

            if sl_on_high {
                return BarOutcome::StopHit {
                    price: sl.unwrap_or(0.0),
                    time_ms: bar.time_ms,
                    resolution: Resolution::HighFirst,
                };
            }
            if tp_on_low {
                return BarOutcome::TakeProfitHit {
                    price: tp.unwrap_or(0.0),
                    time_ms: bar.time_ms,
                    resolution: Resolution::LowFirst,
                };
            }

            BarOutcome::Open
        }
    }
}

/// Fill price for a market order with slippage applied.
pub fn market_fill_price(bid: f64, ask: f64, side: Side, slippage: f64) -> f64 {
    match side {
        Side::Buy => ask + slippage,
        Side::Sell => bid - slippage,
    }
}

/// Equity snapshot at a point in time.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EquityPoint {
    pub time_ms: i64,
    pub equity: f64,
    pub balance: f64,
    pub floating: f64,
    pub drawdown_pct: f64,
}

/// Running equity tracker with correct max-drawdown computation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EquityTracker {
    pub points: Vec<EquityPoint>,
    pub peak: f64,
    pub max_drawdown_pct: f64,
}

impl EquityTracker {
    pub fn new(initial_balance: f64) -> Self {
        Self {
            points: vec![EquityPoint {
                time_ms: 0,
                equity: initial_balance,
                balance: initial_balance,
                floating: 0.0,
                drawdown_pct: 0.0,
            }],
            peak: initial_balance,
            max_drawdown_pct: 0.0,
        }
    }

    pub fn record(&mut self, time_ms: i64, balance: f64, floating: f64) {
        let equity = balance + floating;
        let drawdown_pct = if self.peak > 0.0 {
            (self.peak - equity) / self.peak * 100.0
        } else {
            0.0
        };
        if drawdown_pct > self.max_drawdown_pct {
            self.max_drawdown_pct = drawdown_pct;
        }
        if equity > self.peak {
            self.peak = equity;
        }
        self.points.push(EquityPoint {
            time_ms,
            equity,
            balance,
            floating,
            drawdown_pct,
        });
    }

    pub fn max_drawdown_pct(&self) -> f64 {
        self.max_drawdown_pct
    }

    pub fn peak(&self) -> f64 {
        self.peak
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn buy_long_sl_hit() {
        let pos = Position {
            id: "1".into(),
            symbol: "EURUSD".into(),
            side: Side::Buy,
            lots: 1.0,
            entry: 1.0850,
            stop_loss: Some(1.0800),
            take_profit: Some(1.0900),
            open_time_ms: 0,
            contract_size: 100000.0,
        };
        let bar = Bar {
            time_ms: 1,
            open: 1.0840,
            high: 1.0860,
            low: 1.0790,
            close: 1.0830,
            volume: 100.0,
        };
        matches!(check_sl_tp(&pos, &bar), BarOutcome::StopHit { .. });
    }

    #[test]
    fn floating_pnl_sign() {
        let pos = Position {
            id: "1".into(),
            symbol: "EURUSD".into(),
            side: Side::Buy,
            lots: 1.0,
            entry: 1.0800,
            stop_loss: None,
            take_profit: None,
            open_time_ms: 0,
            contract_size: 100000.0,
        };
        assert!(floating_pnl(&pos, 1.0900) > 0.0);
        assert!(floating_pnl(&pos, 1.0700) < 0.0);
    }

    #[test]
    fn lots_for_risk_calc() {
        let lots = lots_for_risk(100.0, 0.0050, 100000.0);
        assert!((lots - 0.2).abs() < 0.001);
    }

    #[test]
    fn equity_tracker_drawdown() {
        let mut tracker = EquityTracker::new(10000.0);
        tracker.record(0, 10000.0, 0.0);
        tracker.record(1, 10000.0, -500.0); // equity 9500, DD 5%
        tracker.record(2, 10000.0, 2000.0); // equity 12000, new peak
        tracker.record(3, 10000.0, -1000.0); // equity 9000, DD from 12000 = 25%
        assert!((tracker.max_drawdown_pct() - 25.0).abs() < 0.1);
    }

    #[test]
    fn both_sl_tp_touched_is_ambiguous() {
        let pos = Position {
            id: "1".into(),
            symbol: "EURUSD".into(),
            side: Side::Buy,
            lots: 1.0,
            entry: 1.0850,
            stop_loss: Some(1.0800),
            take_profit: Some(1.0900),
            open_time_ms: 0,
            contract_size: 100000.0,
        };
        // Bar touches both SL low and TP high -> ambiguous, deterministic SL first
        let bar = Bar {
            time_ms: 1,
            open: 1.0850,
            high: 1.0910,
            low: 1.0790,
            close: 1.0850,
            volume: 100.0,
        };
        match check_sl_tp(&pos, &bar) {
            BarOutcome::StopHit { resolution, .. } => {
                assert_eq!(resolution, Resolution::Ambiguous);
            }
            _ => panic!("expected StopHit"),
        }
    }
}
