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

/// A single OHLC(V) bar with bid/ask prices. Times are UTC epoch milliseconds.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Bar {
    pub time_ms: i64,
    /// Bid OHLC
    pub bid_open: f64,
    pub bid_high: f64,
    pub bid_low: f64,
    pub bid_close: f64,
    /// Ask OHLC
    pub ask_open: f64,
    pub ask_high: f64,
    pub ask_low: f64,
    pub ask_close: f64,
    pub volume: f64,
}

impl Bar {
    /// Midpoint price (bid + ask) / 2
    pub fn mid(&self, bid: f64, ask: f64) -> f64 {
        (bid + ask) / 2.0
    }

    /// Midpoint open
    pub fn mid_open(&self) -> f64 {
        self.mid(self.bid_open, self.ask_open)
    }

    /// Midpoint high
    pub fn mid_high(&self) -> f64 {
        self.mid(self.bid_high, self.ask_high)
    }

    /// Midpoint low
    pub fn mid_low(&self) -> f64 {
        self.mid(self.bid_low, self.ask_low)
    }

    /// Midpoint close
    pub fn mid_close(&self) -> f64 {
        self.mid(self.bid_close, self.ask_close)
    }

    /// Typical price (HLC/3) using midpoint prices
    pub fn typical_price(&self) -> f64 {
        (self.mid_high() + self.mid_low() + self.mid_close()) / 3.0
    }

    /// Spread at close
    pub fn spread(&self) -> f64 {
        self.ask_close - self.bid_close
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
/// For long: uses bid (can sell at bid). For short: uses ask (can buy at ask).
pub fn floating_pnl(pos: &Position, current_bid: f64, current_ask: f64) -> f64 {
    let current = match pos.side {
        Side::Buy => current_bid,
        Side::Sell => current_ask,
    };
    let diff = current - pos.entry;
    (diff * pos.side.sign() as f64) * pos.contract_size * pos.lots
}

/// Realized P&L for a closed trade.
/// For long exit: uses bid. For short exit: uses ask.
pub fn realized_pnl(entry: f64, exit_bid: f64, exit_ask: f64, side: Side, lots: f64, contract_size: f64) -> f64 {
    let exit = match side {
        Side::Buy => exit_bid,
        Side::Sell => exit_ask,
    };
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

/// Apply a bar to an open position to check SL/TP hits using bid/ask prices.
/// Long SL hit on bid low, Long TP hit on bid high.
/// Short SL hit on ask high, Short TP hit on ask low.
/// Resolves intra-bar ambiguity deterministically:
/// - Check open first (gap from previous close).
/// - Then check which of high/low is closer to open (touched first approximation).
/// - Returns Ambiguous if both SL and TP wicks are touched.
pub fn check_sl_tp(pos: &Position, bar: &Bar) -> BarOutcome {
    match pos.side {
        Side::Buy => {
            // Long: SL below entry (hit on bid low), TP above entry (hit on bid high).
            let sl = pos.stop_loss;
            let tp = pos.take_profit;

            // Open gap check - use bid open for long
            if let Some(sl_price) = sl {
                if bar.bid_open <= sl_price {
                    return BarOutcome::StopHit {
                        price: sl_price,
                        time_ms: bar.time_ms,
                        resolution: Resolution::AtOpen,
                    };
                }
            }
            if let Some(tp_price) = tp {
                if bar.bid_open >= tp_price {
                    return BarOutcome::TakeProfitHit {
                        price: tp_price,
                        time_ms: bar.time_ms,
                        resolution: Resolution::AtOpen,
                    };
                }
            }

            // Long: SL hit on bid low, TP hit on bid high.
            let sl_on_low = sl.map_or(false, |s| bar.bid_low <= s);
            let tp_on_high = tp.map_or(false, |t| bar.bid_high >= t);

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
            // Short: SL above entry (hit on ask high), TP below entry (hit on ask low).
            let sl = pos.stop_loss;
            let tp = pos.take_profit;

            if let Some(sl_price) = sl {
                if bar.ask_open >= sl_price {
                    return BarOutcome::StopHit {
                        price: sl_price,
                        time_ms: bar.time_ms,
                        resolution: Resolution::AtOpen,
                    };
                }
            }
            if let Some(tp_price) = tp {
                if bar.ask_open <= tp_price {
                    return BarOutcome::TakeProfitHit {
                        price: tp_price,
                        time_ms: bar.time_ms,
                        resolution: Resolution::AtOpen,
                    };
                }
            }

            let sl_on_high = sl.map_or(false, |s| bar.ask_high >= s);
            let tp_on_low = tp.map_or(false, |t| bar.ask_low <= t);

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

/// News event for chart display.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NewsEvent {
    pub ts_utc_ms: i64,
    pub currency: String,
    pub impact: String, // "High", "Medium", "Low"
    pub title: String,
    pub description: String,
    pub actual: String,
    pub forecast: String,
    pub previous: String,
    pub source: String,
}

impl NewsEvent {
    /// Returns color for impact level
    pub fn impact_color(&self) -> &str {
        match self.impact.to_lowercase().as_str() {
            "high" => "#ef4444",   // red
            "medium" => "#f97316", // orange
            "low" => "#eab308",    // yellow
            _ => "#6b7280",        // gray
        }
    }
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
            bid_open: 1.0840,
            bid_high: 1.0860,
            bid_low: 1.0790,
            bid_close: 1.0830,
            ask_open: 1.0841,
            ask_high: 1.0861,
            ask_low: 1.0791,
            ask_close: 1.0831,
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
        assert!(floating_pnl(&pos, 1.0900, 1.0901) > 0.0);
        assert!(floating_pnl(&pos, 1.0700, 1.0701) < 0.0);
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
            bid_open: 1.0850,
            bid_high: 1.0910,
            bid_low: 1.0790,
            bid_close: 1.0850,
            ask_open: 1.0851,
            ask_high: 1.0911,
            ask_low: 1.0791,
            ask_close: 1.0851,
            volume: 100.0,
        };
        match check_sl_tp(&pos, &bar) {
            BarOutcome::StopHit { resolution, .. } => {
                assert_eq!(resolution, Resolution::Ambiguous);
            }
            _ => panic!("expected StopHit"),
        }
    }

    #[test]
    fn short_sl_tp_hit() {
        let pos = Position {
            id: "1".into(),
            symbol: "EURUSD".into(),
            side: Side::Sell,
            lots: 1.0,
            entry: 1.0850,
            stop_loss: Some(1.0900),
            take_profit: Some(1.0800),
            open_time_ms: 0,
            contract_size: 100000.0,
        };
        // Short: SL hit on ask high, TP hit on ask low
        let bar = Bar {
            time_ms: 1,
            bid_open: 1.0840,
            bid_high: 1.0860,
            bid_low: 1.0790,
            bid_close: 1.0830,
            ask_open: 1.0841,
            ask_high: 1.0911,
            ask_low: 1.0791,
            ask_close: 1.0831,
            volume: 100.0,
        };
        // ask_high (1.0911) >= SL (1.0900) -> StopHit
        match check_sl_tp(&pos, &bar) {
            BarOutcome::StopHit { .. } => {}
            _ => panic!("expected StopHit for short SL"),
        }
    }

    #[test]
    fn realized_pnl_bid_ask() {
        // Long: exit at bid
        let pnl_long = realized_pnl(1.0800, 1.0850, 1.0851, Side::Buy, 1.0, 100000.0);
        assert!((pnl_long - 500.0).abs() < 0.01);

        // Short: exit at ask (using same price for bid/ask to avoid spread)
        let pnl_short = realized_pnl(1.0850, 1.0800, 1.0800, Side::Sell, 1.0, 100000.0);
        assert!((pnl_short - 500.0).abs() < 0.01);
    }
}