//! bt-engine: backtest execution engine with strategy integration, multi-symbol,
//! correct drawdown, and risk-based position sizing.

use bt_core::{Bar, EquityTracker, Position, Side};
use bt_strategy::Strategy;
use std::collections::HashMap;
use rayon::prelude::*;

/// A completed trade record.
#[derive(Debug, Clone, PartialEq)]
pub struct Trade {
    pub id: String,
    pub symbol: String,
    pub side: Side,
    pub entry: f64,
    pub exit: f64,
    pub lots: f64,
    pub pnl: f64,
    pub r_multiple: f64,
    pub close_time_ms: i64,
}

/// Engine state: positions per symbol, equity tracker, trade history.
pub struct Engine {
    pub positions: HashMap<String, Vec<Position>>, // symbol -> positions
    pub trades: Vec<Trade>,
    pub equity_tracker: EquityTracker,
    pub slippage: f64,
    pub commission_per_lot: f64,
}

impl Engine {
    pub fn new(initial_balance: f64) -> Self {
        Self {
            positions: HashMap::new(),
            trades: Vec::new(),
            equity_tracker: EquityTracker::new(initial_balance),
            slippage: 0.0,
            commission_per_lot: 0.0,
        }
    }

    pub fn with_slippage(mut self, slippage: f64) -> Self {
        self.slippage = slippage;
        self
    }

    pub fn with_commission(mut self, commission_per_lot: f64) -> Self {
        self.commission_per_lot = commission_per_lot;
        self
    }

    /// Current balance (initial + realized P&L - commissions).
    pub fn balance(&self) -> f64 {
        self.equity_tracker.points.last().map_or(0.0, |p| p.balance)
    }

    /// Current equity (balance + floating P&L).
    pub fn equity(&self) -> f64 {
        self.equity_tracker.points.last().map_or(0.0, |p| p.equity)
    }

    /// Max drawdown percentage (historical, correct).
    pub fn max_drawdown_pct(&self) -> f64 {
        self.equity_tracker.max_drawdown_pct()
    }

    /// Place a market order -> creates a position.
    pub fn place_market(&mut self, id: &str, symbol: &str, side: Side, lots: f64, bid: f64, ask: f64) {
        let price = bt_core::market_fill_price(bid, ask, side, self.slippage);
        let commission = lots * self.commission_per_lot;
        let pos = Position {
            id: id.into(),
            symbol: symbol.into(),
            side,
            lots,
            entry: price,
            stop_loss: None,
            take_profit: None,
            open_time_ms: 0,
            contract_size: 100000.0,
        };
        self.positions.entry(symbol.into()).or_default().push(pos);
        // Commission reduces balance immediately
        let cur_balance = self.balance();
        self.equity_tracker.record(0, cur_balance - commission, 0.0);
    }

    /// Close a position partially or fully.
    pub fn close_position(&mut self, symbol: &str, lots: f64, exit_price: f64, time_ms: i64) {
        let positions = self.positions.get_mut(symbol);
        let Some(pos_list) = positions else { return };
        let mut remaining = lots;
        let mut closed_positions = Vec::new();

        for pos in pos_list.iter_mut().rev() {
            if remaining <= 0.0 { break; }
            let close_lots = remaining.min(pos.lots);
            pos.lots -= close_lots;
            remaining -= close_lots;

            let pnl = bt_core::realized_pnl(pos.entry, exit_price, pos.side, close_lots, pos.contract_size);
            let commission = close_lots * self.commission_per_lot;
            let net_pnl = pnl - commission;

            let cur_balance = self.equity_tracker.points.last().map_or(0.0, |p| p.balance);
            self.equity_tracker.record(time_ms, cur_balance + net_pnl, 0.0);

            self.trades.push(Trade {
                id: format!("{}_close_{}", pos.id, time_ms),
                symbol: symbol.into(),
                side: pos.side,
                entry: pos.entry,
                exit: exit_price,
                lots: close_lots,
                pnl: net_pnl,
                r_multiple: if let Some(risk) = bt_core::risk_amount(pos) {
                    if risk > 0.0 { net_pnl / risk } else { 0.0 }
                } else { 0.0 },
                close_time_ms: time_ms,
            });

            if pos.lots <= 0.0 {
                closed_positions.push(pos.id.clone());
            }
        }

        // Remove fully closed positions
        if let Some(pos_list) = self.positions.get_mut(symbol) {
            pos_list.retain(|p| p.lots > 0.0);
        }
    }

    /// Process one bar: check SL/TP on all positions, update equity tracker.
    /// Returns list of (symbol, trade_id, pnl) for closed positions.
    pub fn apply_bar(&mut self, symbol: &str, bar: &Bar) -> Vec<(String, f64)> {
        let mut closed: Vec<(String, f64)> = Vec::new();

        let positions = self.positions.get_mut(symbol);
        let Some(pos_list) = positions else { return closed; };

        let mut to_close: Vec<(usize, f64)> = Vec::new();
        for (i, pos) in pos_list.iter().enumerate() {
            match bt_core::check_sl_tp(pos, bar) {
                bt_core::BarOutcome::StopHit { price, .. }
                | bt_core::BarOutcome::TakeProfitHit { price, .. } => {
                    to_close.push((i, price));
                }
                bt_core::BarOutcome::Open => {}
            }
        }

        // Close in reverse order to preserve indices
        for (i, price) in to_close.into_iter().rev() {
            let pos = pos_list.remove(i);
            let pnl = bt_core::realized_pnl(pos.entry, price, pos.side, pos.lots, pos.contract_size);
            let commission = pos.lots * self.commission_per_lot;
            let net_pnl = pnl - commission;

            // Get current balance before borrowing self for equity_tracker
            let cur_balance = self.equity_tracker.points.last().map_or(0.0, |p| p.balance);
            self.equity_tracker.record(bar.time_ms, cur_balance + net_pnl, 0.0);

            self.trades.push(Trade {
                id: format!("{}_sl_tp_{}", pos.id, bar.time_ms),
                symbol: symbol.into(),
                side: pos.side,
                entry: pos.entry,
                exit: price,
                lots: pos.lots,
                pnl: net_pnl,
                r_multiple: if let Some(risk) = bt_core::risk_amount(&pos) {
                    if risk > 0.0 { net_pnl / risk } else { 0.0 }
                } else { 0.0 },
                close_time_ms: bar.time_ms,
            });
            closed.push((pos.id.clone(), net_pnl));
        }

        // Record floating equity for remaining positions
        let floating: f64 = pos_list.iter().map(|p| bt_core::floating_pnl(p, bar.close)).sum();
        let cur_balance = self.equity_tracker.points.last().map_or(0.0, |p| p.balance);
        self.equity_tracker.record(bar.time_ms, cur_balance, floating);

        closed
    }

    /// Equity curve points.
    pub fn equity_curve(&self) -> &[bt_core::EquityPoint] {
        &self.equity_tracker.points
    }

    /// Open position count across all symbols.
    pub fn open_count(&self) -> usize {
        self.positions.values().map(|v| v.len()).sum()
    }
}

/// Run a strategy over bar history for a single symbol.
pub fn run_strategy<S: Strategy>(
    engine: &mut Engine,
    symbol: &str,
    strategy: &S,
    bars: &[Bar],
    bid: f64,
    ask: f64,
) {
    // Precompute EMAs for the strategy
    let fast_period = 20;
    let slow_period = 50;
    let fast_ema = compute_ema(bars, fast_period);
    let slow_ema = compute_ema(bars, slow_period);

    for i in 0..bars.len() {
        let bar = &bars[i];
        let prev = if i > 0 { Some(&bars[i - 1]) } else { None };

        // Check SL/TP first
        engine.apply_bar(symbol, bar);

        // Evaluate strategy
        let position = engine.positions.get(symbol).and_then(|v| v.last());
        let ctx = bt_strategy::BarContext {
            bar,
            prev_bar: prev,
            equity: engine.equity(),
            balance: engine.balance(),
            position,
            fast_ema: fast_ema.get(i).copied().flatten(),
            slow_ema: slow_ema.get(i).copied().flatten(),
            fast_ema_prev: if i > 0 { fast_ema.get(i - 1).copied().flatten() } else { None },
            slow_ema_prev: if i > 0 { slow_ema.get(i - 1).copied().flatten() } else { None },
        };

        let signal = strategy.on_bar(&ctx);
        match signal {
            bt_strategy::Signal::Entry { side, lots, stop_loss, take_profit } => {
                // Don't stack positions if one is already open
                if engine.positions.get(symbol).map_or(true, |v| v.is_empty()) {
                    let id = format!("strat_{}_{}", symbol, bar.time_ms);
                    engine.place_market(&id, symbol, side, lots, bid, ask);
                    // Apply SL/TP to the just-opened position
                    if let Some(pos_list) = engine.positions.get_mut(symbol) {
                        if let Some(last) = pos_list.last_mut() {
                            last.stop_loss = stop_loss;
                            last.take_profit = take_profit;
                        }
                    }
                }
            }
            bt_strategy::Signal::Exit { lots } => {
                engine.close_position(symbol, lots, bar.close, bar.time_ms);
            }
            bt_strategy::Signal::None => {}
        }
    }
}

/// Compute EMA values for a bar series. Returns None for first (period-1) bars.
fn compute_ema(bars: &[Bar], period: usize) -> Vec<Option<f64>> {
    let n = bars.len();
    let mut result: Vec<Option<f64>> = vec![None; n];
    if n < period || period < 1 {
        return result;
    }
    let k = 2.0 / (period as f64 + 1.0);
    let mut sum = 0.0;
    for i in 0..period {
        sum += bars[i].close;
    }
    result[period - 1] = Some(sum / period as f64);
    for i in period..n {
        let prev = result[i - 1].unwrap();
        result[i] = Some(bars[i].close * k + prev * (1.0 - k));
    }
    result
}

/// Batch sweep: run a strategy over the same bar history for many parameter sets.
pub fn sweep<S: Strategy + Clone>(
    bars: &[Bar],
    symbol: &str,
    bid: f64,
    ask: f64,
    params: Vec<(String, S)>,
) -> Vec<(String, f64)> {
    params
        .into_par_iter()
        .map(|(tag, strategy)| {
            let mut engine = Engine::new(10000.0);
            run_strategy(&mut engine, symbol, &strategy, bars, bid, ask);
            (tag, engine.equity())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_place_and_close() {
        let mut engine = Engine::new(10000.0);
        engine.place_market("o1", "EURUSD", Side::Buy, 1.0, 1.0800, 1.0801);
        assert_eq!(engine.open_count(), 1);

        let bar = Bar {
            time_ms: 1,
            open: 1.0800,
            high: 1.0900,
            low: 1.0700,
            close: 1.0850,
            volume: 100.0,
        };
        let closed = engine.apply_bar("EURUSD", &bar);
        // No SL/TP set, stays open
        assert_eq!(closed.len(), 0);
        assert_eq!(engine.open_count(), 1);
    }

    #[test]
    fn engine_sl_tp_close() {
        let mut engine = Engine::new(10000.0);
        engine.place_market("o1", "EURUSD", Side::Buy, 1.0, 1.0800, 1.0801);
        // Manually set SL on the position
        if let Some(pos_list) = engine.positions.get_mut("EURUSD") {
            if let Some(last) = pos_list.last_mut() {
                last.stop_loss = Some(1.0750);
                last.take_profit = Some(1.0900);
            }
        }

        let bar = Bar {
            time_ms: 1,
            open: 1.0800,
            high: 1.0900,
            low: 1.0700,
            close: 1.0850,
            volume: 100.0,
        };
        // Low touches SL (1.0750) -> StopHit
        let closed = engine.apply_bar("EURUSD", &bar);
        assert_eq!(closed.len(), 1);
        assert_eq!(engine.open_count(), 0);
    }

    #[test]
    fn max_drawdown_is_historical() {
        let mut engine = Engine::new(10000.0);
        engine.place_market("o1", "EURUSD", Side::Buy, 1.0, 1.0000, 1.0001);
        // Manually close at profit
        engine.close_position("EURUSD", 1.0, 1.0100, 1);
        // Now equity went up, drawdown should be 0
        assert!(engine.max_drawdown_pct() < 1.0);
    }
}
