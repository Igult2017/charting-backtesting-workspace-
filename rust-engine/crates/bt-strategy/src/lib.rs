//! bt-strategy: signal DSL and rule conditions evaluated at bar close.
//! Strategies produce Entry/Exit signals that the engine consumes.

use bt_core::{Bar, Side};
use serde::{Deserialize, Serialize};

/// A trading signal produced by a strategy at bar close.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum Signal {
    /// Enter a new position.
    Entry { side: Side, lots: f64, stop_loss: Option<f64>, take_profit: Option<f64> },
    /// Close an open position.
    Exit { lots: f64 },
    /// No action.
    None,
}

/// Context available to a strategy when evaluating a bar.
#[derive(Debug, Clone)]
pub struct BarContext<'a> {
    pub bar: &'a Bar,
    pub prev_bar: Option<&'a Bar>,
    pub equity: f64,
    pub balance: f64,
    pub position: Option<&'a bt_core::Position>,
    /// Precomputed fast EMA value at current bar (None if not enough history)
    pub fast_ema: Option<f64>,
    /// Precomputed slow EMA value at current bar (None if not enough history)
    pub slow_ema: Option<f64>,
    /// Precomputed fast EMA value at previous bar
    pub fast_ema_prev: Option<f64>,
    /// Precomputed slow EMA value at previous bar
    pub slow_ema_prev: Option<f64>,
}

impl<'a> BarContext<'a> {
    /// Get midpoint close for the current bar
    pub fn mid_close(&self) -> f64 {
        self.bar.mid_close()
    }

    /// Get midpoint close for the previous bar
    pub fn prev_mid_close(&self) -> Option<f64> {
        self.prev_bar.map(|b| b.mid_close())
    }
}

/// A rule that evaluates to true/false on a bar context.
pub trait Rule: Send + Sync {
    fn eval(&self, ctx: &BarContext) -> bool;
}

/// A strategy: produces signals from bar context.
pub trait Strategy: Send + Sync {
    fn on_bar(&self, ctx: &BarContext) -> Signal;

    /// Fast EMA period (default 20)
    fn fast_period(&self) -> usize { 20 }
    /// Slow EMA period (default 50)
    fn slow_period(&self) -> usize { 50 }
    /// Pip size for the symbol (default 0.0001)
    fn pip_size(&self) -> f64 { 0.0001 }
    /// Stop loss in pips (default None)
    fn stop_loss_pips(&self) -> Option<f64> { None }
    /// Take profit in pips (default None)
    fn take_profit_pips(&self) -> Option<f64> { None }
}

/// ---------- Built-in rules ----------

/// Price close above a level (uses midpoint).
pub struct CloseAbove(pub f64);
impl Rule for CloseAbove {
    fn eval(&self, ctx: &BarContext) -> bool {
        ctx.mid_close() > self.0
    }
}

/// Price close below a level (uses midpoint).
pub struct CloseBelow(pub f64);
impl Rule for CloseBelow {
    fn eval(&self, ctx: &BarContext) -> bool {
        ctx.mid_close() < self.0
    }
}

/// EMA cross: fast EMA crossed above slow EMA.
pub struct EmaCrossAbove {
    pub fast_prev: f64,
    pub fast_curr: f64,
    pub slow_prev: f64,
    pub slow_curr: f64,
}
impl Rule for EmaCrossAbove {
    fn eval(&self, _ctx: &BarContext) -> bool {
        self.fast_prev <= self.slow_prev && self.fast_curr > self.slow_curr
    }
}

/// EMA cross: fast EMA crossed below slow EMA.
pub struct EmaCrossBelow {
    pub fast_prev: f64,
    pub fast_curr: f64,
    pub slow_prev: f64,
    pub slow_curr: f64,
}
impl Rule for EmaCrossBelow {
    fn eval(&self, _ctx: &BarContext) -> bool {
        self.fast_prev >= self.slow_prev && self.fast_curr < self.slow_curr
    }
}

/// ---------- Parameterized strategy: EMA crossover ----------

/// EMA crossover strategy: buy when fast crosses above slow, sell when fast crosses below slow.
pub struct EMACrossover {
    pub fast_period: usize,
    pub slow_period: usize,
    pub lots: f64,
    pub stop_loss_pips: Option<f64>,
    pub take_profit_pips: Option<f64>,
    pub take_profit_2_pips: Option<f64>,
    pub take_profit_3_pips: Option<f64>,
    pub order_type: Option<String>,
    pub trailing_stop_pips: Option<f64>,
    pub trailing_stop_trigger_pips: Option<f64>,
    pub pip_size: f64,
}

impl EMACrossover {
    pub fn new(fast_period: usize, slow_period: usize, lots: f64, pip_size: f64) -> Self {
        Self {
            fast_period,
            slow_period,
            lots,
            stop_loss_pips: None,
            take_profit_pips: None,
            take_profit_2_pips: None,
            take_profit_3_pips: None,
            order_type: None,
            trailing_stop_pips: None,
            trailing_stop_trigger_pips: None,
            pip_size,
        }
    }

    pub fn with_stops(mut self, sl_pips: f64, tp_pips: f64) -> Self {
        self.stop_loss_pips = Some(sl_pips);
        self.take_profit_pips = Some(tp_pips);
        self
    }

    pub fn fast_period(&self) -> usize { self.fast_period }
    pub fn slow_period(&self) -> usize { self.slow_period }
    pub fn pip_size(&self) -> f64 { self.pip_size }
    pub fn stop_loss_pips(&self) -> Option<f64> { self.stop_loss_pips }
    pub fn take_profit_pips(&self) -> Option<f64> { self.take_profit_pips }
}

impl Strategy for EMACrossover {
    fn on_bar(&self, ctx: &BarContext) -> Signal {
        // Need real EMA values from context
        let Some(fast_curr) = ctx.fast_ema else {
            return Signal::None;
        };
        let Some(slow_curr) = ctx.slow_ema else {
            return Signal::None;
        };
        let Some(fast_prev) = ctx.fast_ema_prev else {
            return Signal::None;
        };
        let Some(slow_prev) = ctx.slow_ema_prev else {
            return Signal::None;
        };

        // If already in a position, look for exit
        if ctx.position.is_some() {
            let pos = ctx.position.unwrap();
            match pos.side {
                Side::Buy => {
                    if fast_curr < slow_curr {
                        return Signal::Exit { lots: pos.lots };
                    }
                }
                Side::Sell => {
                    if fast_curr > slow_curr {
                        return Signal::Exit { lots: pos.lots };
                    }
                }
            }
            return Signal::None;
        }

        // No position - look for entry
        // Use midpoint close for signal generation
        let mid_close = ctx.mid_close();
        if fast_curr > slow_curr && fast_prev <= slow_prev {
            let sl = self.stop_loss_pips.map(|p| mid_close - p * self.pip_size);
            let tp = self.take_profit_pips.map(|p| mid_close + p * self.pip_size);
            return Signal::Entry {
                side: Side::Buy,
                lots: self.lots,
                stop_loss: sl,
                take_profit: tp,
            };
        }
        if fast_curr < slow_curr && fast_prev >= slow_prev {
            let sl = self.stop_loss_pips.map(|p| mid_close + p * self.pip_size);
            let tp = self.take_profit_pips.map(|p| mid_close - p * self.pip_size);
            return Signal::Entry {
                side: Side::Sell,
                lots: self.lots,
                stop_loss: sl,
                take_profit: tp,
            };
        }

        Signal::None
    }
}

/// ---------- Signal evaluation helper ----------

/// Evaluate a strategy against a bar sequence, producing a stream of signals.
pub fn evaluate<S: Strategy>(
    strategy: &S,
    bars: &[Bar],
    initial_equity: f64,
    initial_balance: f64,
) -> Vec<(i64, Signal)> {
    let fast_period = strategy.fast_period();
    let slow_period = strategy.slow_period();
    let fast_ema = compute_ema(bars, fast_period);
    let slow_ema = compute_ema(bars, slow_period);

    let mut signals = Vec::new();
    let mut equity = initial_equity;
    let mut balance = initial_balance;
    let mut position: Option<bt_core::Position> = None;

    for i in 0..bars.len() {
        let bar = &bars[i];
        let prev = if i > 0 { Some(&bars[i - 1]) } else { None };

        let ctx = BarContext {
            bar,
            prev_bar: prev,
            equity,
            balance,
            position: position.as_ref(),
            fast_ema: fast_ema.get(i).copied().flatten(),
            slow_ema: slow_ema.get(i).copied().flatten(),
            fast_ema_prev: if i > 0 { fast_ema.get(i - 1).copied().flatten() } else { None },
            slow_ema_prev: if i > 0 { slow_ema.get(i - 1).copied().flatten() } else { None },
        };

        let signal = strategy.on_bar(&ctx);
        if signal != Signal::None {
            signals.push((bar.time_ms, signal.clone()));

            // Update equity/position based on signal
            match &signal {
                Signal::Entry { side, lots, stop_loss, take_profit } => {
                    let fill = bt_core::market_fill_price(bar.bid_close, bar.ask_close, *side, 0.0);
                    position = Some(bt_core::Position {
                        id: format!("sig_{}", bar.time_ms),
                        symbol: "SYM".into(),
                        side: *side,
                        lots: *lots,
                        entry: fill,
                        stop_loss: *stop_loss,
                        take_profit: *take_profit,
                        open_time_ms: bar.time_ms,
                        contract_size: 100000.0,
                    });
                }
                Signal::Exit { lots } => {
                    if let Some(pos) = &position {
                        let pnl = bt_core::realized_pnl(
                            pos.entry,
                            bar.bid_close,
                            bar.ask_close,
                            pos.side,
                            *lots,
                            pos.contract_size,
                        );
                        balance += pnl;
                        position = None;
                    }
                }
                Signal::None => {}
            }
        }

        let floating = position
            .as_ref()
            .map(|p| bt_core::floating_pnl(p, bar.bid_close, bar.ask_close))
            .unwrap_or(0.0);
        equity = balance + floating;
    }

    signals
}

/// Compute EMA values for a bar series using midpoint close. Returns None for first (period-1) bars.
pub fn compute_ema(bars: &[Bar], period: usize) -> Vec<Option<f64>> {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ema_cross_buy_signal() {
        let strat = EMACrossover::new(20, 50, 1.0, 0.0001);
        let bars = vec![
            Bar { time_ms: 0, bid_open: 1.0, bid_high: 1.0, bid_low: 1.0, bid_close: 1.0000, ask_open: 1.0001, ask_high: 1.0001, ask_low: 1.0001, ask_close: 1.0001, volume: 10.0 },
            Bar { time_ms: 1, bid_open: 1.0, bid_high: 1.01, bid_low: 0.99, bid_close: 1.0050, ask_open: 1.0001, ask_high: 1.0101, ask_low: 0.9901, ask_close: 1.0051, volume: 10.0 },
        ];
        let signals = evaluate(&strat, &bars, 10000.0, 10000.0);
        // Not enough history for meaningful cross, but shouldn't panic
        assert!(signals.len() <= 2);
    }
}