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

/// A working or filled order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Order {
    pub id: String,
    pub symbol: String,
    pub side: Side,
    pub r#type: OrderType,
    pub qty: f64,
    /// Limit or trigger price. For market orders this is unused.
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
    StopHit { price: f64, time_ms: i64 },
    /// Take profit hit at this price/time.
    TakeProfitHit { price: f64, time_ms: i64 },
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

/// Apply a bar to an open position to check SL/TP hits.
/// Uses bar high/low so a wick through SL/TP triggers even if close doesn't.
pub fn check_sl_tp(pos: &Position, bar: &Bar) -> BarOutcome {
    match pos.side {
        Side::Buy => {
            // Long: SL below entry, TP above entry.
            if let Some(sl) = pos.stop_loss {
                if bar.low <= sl {
                    return BarOutcome::StopHit {
                        price: sl,
                        time_ms: bar.time_ms,
                    };
                }
            }
            if let Some(tp) = pos.take_profit {
                if bar.high >= tp {
                    return BarOutcome::TakeProfitHit {
                        price: tp,
                        time_ms: bar.time_ms,
                    };
                }
            }
            BarOutcome::Open
        }
        Side::Sell => {
            // Short: SL above entry, TP below entry.
            if let Some(sl) = pos.stop_loss {
                if bar.high >= sl {
                    return BarOutcome::StopHit {
                        price: sl,
                        time_ms: bar.time_ms,
                    };
                }
            }
            if let Some(tp) = pos.take_profit {
                if bar.low <= tp {
                    return BarOutcome::TakeProfitHit {
                        price: tp,
                        time_ms: bar.time_ms,
                    };
                }
            }
            BarOutcome::Open
        }
    }
}

/// Fill price for a market order with slippage applied.
/// Buy fills at ask (+ slippage), Sell at bid (- slippage).
pub fn market_fill_price(bid: f64, ask: f64, side: Side, slippage: f64) -> f64 {
    match side {
        Side::Buy => ask + slippage,
        Side::Sell => bid - slippage,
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
}
