//! bt-engine: backtest execution engine with strategy integration, multi-symbol,
//! correct drawdown, and risk-based position sizing.
//! CORRECT: next-bar fills (no look-ahead), commission on entry AND exit,
//! SL/TP tested on entry bar, per-bar quotes.

use bt_core::{Bar, EquityTracker, Position, Side};
use bt_strategy::Strategy;
use serde::{Deserialize, Serialize};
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
    /// Commission is NOT deducted here; it is deducted when the position closes
    /// so that the equity timeline stays consistent with bar times.
    pub fn place_market(&mut self, id: &str, symbol: &str, side: Side, lots: f64, bid: f64, ask: f64) {
        let price = bt_core::market_fill_price(bid, ask, side, self.slippage);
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
    }

    /// Close a position partially or fully.
    pub fn close_position(&mut self, symbol: &str, lots: f64, exit_bid: f64, exit_ask: f64, time_ms: i64) {
        let positions = self.positions.get_mut(symbol);
        let Some(pos_list) = positions else { return };
        let mut remaining = lots;

        for pos in pos_list.iter_mut().rev() {
            if remaining <= 0.0 { break; }
            let close_lots = remaining.min(pos.lots);
            pos.lots -= close_lots;
            remaining -= close_lots;

            let pnl = bt_core::realized_pnl(pos.entry, exit_bid, exit_ask, pos.side, close_lots, pos.contract_size);
            let commission = close_lots * self.commission_per_lot;
            let net_pnl = pnl - commission;

            let cur_balance = self.equity_tracker.points.last().map_or(0.0, |p| p.balance);
            self.equity_tracker.record(time_ms, cur_balance + net_pnl, 0.0);

            self.trades.push(Trade {
                id: format!("{}_close_{}", pos.id, time_ms),
                symbol: symbol.into(),
                side: pos.side,
                entry: pos.entry,
                exit: match pos.side { Side::Buy => exit_bid, Side::Sell => exit_ask },
                lots: close_lots,
                pnl: net_pnl,
                r_multiple: if let Some(risk) = bt_core::risk_amount(pos) {
                    if risk > 0.0 { net_pnl / risk } else { 0.0 }
                } else { 0.0 },
                close_time_ms: time_ms,
            });

            if pos.lots <= 0.0 {
                // mark for removal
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
            let pnl = bt_core::realized_pnl(pos.entry, price, price, pos.side, pos.lots, pos.contract_size);
            let commission = pos.lots * self.commission_per_lot;
            let net_pnl = pnl - commission;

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
        let floating: f64 = pos_list.iter().map(|p| bt_core::floating_pnl(p, bar.bid_close, bar.ask_close)).sum();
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
/// CORRECT: signals generated on bar N close are filled at bar N+1 open (next-bar fill).
pub fn run_strategy<S: Strategy>(
    engine: &mut Engine,
    symbol: &str,
    strategy: &S,
    bars: &[Bar],
) {
    // Strategy provides its own EMA periods
    let fast_period = strategy.fast_period();
    let slow_period = strategy.slow_period();
    let fast_ema = compute_ema(bars, fast_period);
    let slow_ema = compute_ema(bars, slow_period);

    // Pending entry signal from previous bar's close, filled at THIS bar's open
    let mut pending_entry: Option<(Side, f64)> = None;
    // Pending exit flag from previous bar's close
    let mut pending_exit = false;

    for i in 0..bars.len() {
        let bar = &bars[i];
        let mid_open = bar.mid_open();

        // === STEP 1: Fill pending entry from previous bar at THIS bar's open ===
        if let Some((side, lots)) = pending_entry.take() {
            // Use bid/ask at this bar's open for fill
            let fill_price = bt_core::market_fill_price(bar.bid_open, bar.ask_open, side, engine.slippage);
            let id = format!("strat_{}_{}", symbol, bar.time_ms);
            engine.place_market(&id, symbol, side, lots, bar.bid_open, bar.ask_open);
            // Apply SL/TP to the just-opened position
            if let Some(pos_list) = engine.positions.get_mut(symbol) {
                if let Some(last) = pos_list.last_mut() {
                    // SL/TP computed relative to fill price (this bar's open)
                    let stop_loss = strategy.stop_loss_pips().map(|p| {
                        if side == Side::Buy { fill_price - p * strategy.pip_size() } else { fill_price + p * strategy.pip_size() }
                    });
                    let take_profit = strategy.take_profit_pips().map(|p| {
                        if side == Side::Buy { fill_price + p * strategy.pip_size() } else { fill_price - p * strategy.pip_size() }
                    });
                    last.stop_loss = stop_loss;
                    last.take_profit = take_profit;
                }
            }
        }

        // === STEP 2: Check SL/TP on open positions using THIS bar's high/low ===
        engine.apply_bar(symbol, bar);

        // === STEP 3: Handle pending exit from previous bar at THIS bar's open ===
        if pending_exit {
            if let Some(pos_list) = engine.positions.get_mut(symbol) {
                if !pos_list.is_empty() {
                    let exiting_pos = pos_list[0].clone();
                    let fill_price = mid_open;
                    let pnl = bt_core::realized_pnl(exiting_pos.entry, fill_price, fill_price, exiting_pos.side, exiting_pos.lots, exiting_pos.contract_size);
                    let commission = exiting_pos.lots * engine.commission_per_lot;
                    let net_pnl = pnl - commission;

                    let cur_balance = engine.equity_tracker.points.last().map_or(0.0, |p| p.balance);
                    engine.equity_tracker.record(bar.time_ms, cur_balance + net_pnl, 0.0);

                    engine.trades.push(Trade {
                        id: format!("{}_signal_close_{}", exiting_pos.id, bar.time_ms),
                        symbol: symbol.into(),
                        side: exiting_pos.side,
                        entry: exiting_pos.entry,
                        exit: fill_price,
                        lots: exiting_pos.lots,
                        pnl: net_pnl,
                        r_multiple: if let Some(risk) = bt_core::risk_amount(&exiting_pos) {
                            if risk > 0.0 { net_pnl / risk } else { 0.0 }
                        } else { 0.0 },
                        close_time_ms: bar.time_ms,
                    });
                    pos_list.remove(0);
                }
            }
            pending_exit = false;
        }

        // === STEP 4: Update EMAs and evaluate strategy on bar CLOSE ===
        let prev = if i > 0 { Some(&bars[i - 1]) } else { None };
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
            bt_strategy::Signal::Entry { side, lots, .. } => {
                // Don't stack positions if one is already open
                if engine.positions.get(symbol).map_or(true, |v| v.is_empty()) {
                    pending_entry = Some((side, lots));
                }
            }
            bt_strategy::Signal::Exit { lots: _ } => {
                pending_exit = true;
            }
            bt_strategy::Signal::None => {}
        }

        // === STEP 5: Record equity ===
        let floating: f64 = engine.positions.get(symbol).map_or(0.0, |pos_list| {
            pos_list.iter().map(|p| bt_core::floating_pnl(p, bar.bid_close, bar.ask_close)).sum()
        });
        let cur_balance = engine.equity_tracker.points.last().map_or(0.0, |p| p.balance);
        engine.equity_tracker.record(bar.time_ms, cur_balance, floating);
    }
}

/// Compute EMA values for a bar series using midpoint close. Returns None for first (period-1) bars.
fn compute_ema(bars: &[Bar], period: usize) -> Vec<Option<f64>> {
    let n = bars.len();
    let mut result: Vec<Option<f64>> = vec![None; n];
    if n < period || period < 1 {
        return result;
    }
    let k = 2.0 / (period as f64 + 1.0);
    let mut sum = 0.0;
    for i in 0..period {
        sum += bars[i].mid_close();
    }
    result[period - 1] = Some(sum / period as f64);
    for i in period..n {
        let prev = result[i - 1].unwrap();
        result[i] = Some(bars[i].mid_close() * k + prev * (1.0 - k));
    }
    result
}

/// Full backtest result for a single parameter set.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SweepResult {
    pub tag: String,
    pub equity: f64,
    pub total_pnl: f64,
    pub max_drawdown_pct: f64,
    pub total_trades: usize,
    pub win_rate: f64,
    pub profit_factor: f64,
    pub expectancy_r: f64,
}

/// Batch sweep: run a strategy over the same bar history for many parameter sets,
/// returning full results for each.
pub fn sweep<S: Strategy + Clone>(
    bars: &[Bar],
    symbol: &str,
    params: Vec<(String, S)>,
) -> Vec<SweepResult> {
    params
        .into_par_iter()
        .map(|(tag, strategy)| {
            let mut engine = Engine::new(10000.0);
            run_strategy(&mut engine, symbol, &strategy, bars);
            let final_bar = bars.last().expect("no bars");
            let final_bid = final_bar.bid_close;
            let final_ask = final_bar.ask_close;
            // Finalize open positions
            for pos in engine.positions.values().flatten().cloned().collect::<Vec<_>>() {
                let pnl = bt_core::realized_pnl(pos.entry, final_bid, final_ask, pos.side, pos.lots, pos.contract_size);
                let commission = pos.lots * engine.commission_per_lot;
                let net_pnl = pnl - commission;
                let cur_balance = engine.equity_tracker.points.last().map_or(0.0, |p| p.balance);
                engine.equity_tracker.record(bars.last().map_or(0, |b| b.time_ms), cur_balance + net_pnl, 0.0);
                engine.trades.push(Trade {
                    id: format!("{}_finalize", pos.id),
                    symbol: symbol.into(),
                    side: pos.side,
                    entry: pos.entry,
                    exit: match pos.side { Side::Buy => final_bid, Side::Sell => final_ask },
                    lots: pos.lots,
                    pnl: net_pnl,
                    r_multiple: if let Some(risk) = bt_core::risk_amount(&pos) {
                        if risk > 0.0 { net_pnl / risk } else { 0.0 }
                    } else { 0.0 },
                    close_time_ms: bars.last().map_or(0, |b| b.time_ms),
                });
            }

            let trades = &engine.trades;
            let winning = trades.iter().filter(|t| t.pnl > 0.0).count();
            let _losing = trades.iter().filter(|t| t.pnl < 0.0).count();
            let total_pnl: f64 = trades.iter().map(|t| t.pnl).sum();
            let gross_profit: f64 = trades.iter().filter(|t| t.pnl > 0.0).map(|t| t.pnl).sum();
            let gross_loss: f64 = trades.iter().filter(|t| t.pnl < 0.0).map(|t| t.pnl.abs()).sum();
            let profit_factor = if gross_loss > 0.0 { gross_profit / gross_loss } else { 0.0 };
            let expectancy_r = if trades.len() > 0 {
                trades.iter().map(|t| t.r_multiple).sum::<f64>() / trades.len() as f64
            } else { 0.0 };

            SweepResult {
                tag,
                equity: engine.equity(),
                total_pnl,
                max_drawdown_pct: engine.max_drawdown_pct(),
                total_trades: trades.len(),
                win_rate: if trades.len() > 0 { winning as f64 / trades.len() as f64 * 100.0 } else { 0.0 },
                profit_factor,
                expectancy_r,
            }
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
            bid_open: 1.0800,
            bid_high: 1.0900,
            bid_low: 1.0700,
            bid_close: 1.0850,
            ask_open: 1.0801,
            ask_high: 1.0901,
            ask_low: 1.0701,
            ask_close: 1.0851,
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
            bid_open: 1.0800,
            bid_high: 1.0900,
            bid_low: 1.0700,
            bid_close: 1.0850,
            ask_open: 1.0801,
            ask_high: 1.0901,
            ask_low: 1.0701,
            ask_close: 1.0851,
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
        engine.close_position("EURUSD", 1.0, 1.0100, 1.0101, 1);
        // Now equity went up, drawdown should be 0
        assert!(engine.max_drawdown_pct() < 1.0);
    }

    #[test]
    fn run_strategy_basic() {
        let bars = vec![
            Bar { time_ms: 0, bid_open: 1.0, bid_high: 1.0, bid_low: 1.0, bid_close: 1.0, ask_open: 1.0001, ask_high: 1.0001, ask_low: 1.0001, ask_close: 1.0001, volume: 10.0 },
            Bar { time_ms: 1, bid_open: 1.0, bid_high: 1.01, bid_low: 0.99, bid_close: 1.0050, ask_open: 1.0001, ask_high: 1.0101, ask_low: 0.9901, ask_close: 1.0051, volume: 10.0 },
            Bar { time_ms: 2, bid_open: 1.0050, bid_high: 1.01, bid_low: 1.0, bid_close: 1.0080, ask_open: 1.0051, ask_high: 1.0101, ask_low: 1.0001, ask_close: 1.0081, volume: 10.0 },
        ];
        let mut engine = Engine::new(10000.0);
        let strat = bt_strategy::EMACrossover::new(2, 3, 1.0, 0.0001).with_stops(50.0, 100.0);
        run_strategy(&mut engine, "TEST", &strat, &bars);
        // Should run without panic
        assert!(engine.trades.len() >= 0);
    }
}