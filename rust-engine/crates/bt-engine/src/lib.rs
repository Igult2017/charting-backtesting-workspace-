//! bt-engine: interactive replay stepper + rayon batch sweep runner.

use bt_core::{Bar, Fill, Position, Side};
use rayon::prelude::*;


/// Playback state of the replay controller.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReplayState {
    Stopped,
    Playing,
    Paused,
}

/// Interactive replay cursor over a sorted bar slice.
pub struct ReplayController {
    bars: Vec<Bar>,
    state: ReplayState,
    index: usize,
    speed: f64, // bars per tick
}

impl ReplayController {
    pub fn new(bars: Vec<Bar>) -> Self {
        Self {
            bars,
            state: ReplayState::Stopped,
            index: 0,
            speed: 1.0,
        }
    }

    pub fn state(&self) -> ReplayState {
        self.state
    }

    pub fn index(&self) -> usize {
        self.index
    }

    pub fn speed(&self) -> f64 {
        self.speed
    }

    pub fn current(&self) -> Option<&Bar> {
        self.bars.get(self.index)
    }

    pub fn play(&mut self) {
        self.state = ReplayState::Playing;
    }

    pub fn pause(&mut self) {
        self.state = ReplayState::Paused;
    }

    pub fn stop(&mut self) {
        self.state = ReplayState::Stopped;
        self.index = 0;
    }

    pub fn set_speed(&mut self, speed: f64) {
        self.speed = speed.max(0.1);
    }

    /// Step forward one bar (works in any state).
    pub fn step(&mut self) -> Option<&Bar> {
        if self.index + 1 < self.bars.len() {
            self.index += 1;
            self.bars.get(self.index)
        } else {
            None
        }
    }

    /// Seek to the first bar at or after ts_ms.
    pub fn seek(&mut self, ts_ms: i64) -> Option<&Bar> {
        let i = bt_data::seek(&self.bars, ts_ms);
        if i < self.bars.len() {
            self.index = i;
            self.bars.get(self.index)
        } else {
            None
        }
    }

    /// Advance by `steps` bars. Returns cloned bars advanced over.
    pub fn advance(&mut self, steps: usize) -> Vec<Bar> {
        let mut out = Vec::new();
        for _ in 0..steps {
            let next_index = self.index + 1;
            if next_index < self.bars.len() {
                self.index = next_index;
                out.push(self.bars[self.index].clone());
            } else {
                break;
            }
        }
        out
    }
}

/// Engine state: open positions + executed fills + equity.
pub struct Engine {
    pub positions: Vec<Position>,
    pub fills: Vec<Fill>,
    pub equity: f64,
    pub balance: f64,
    pub max_equity: f64,
    pub slippage: f64,
    pub commission_per_lot: f64,
}

impl Engine {
    pub fn new(balance: f64) -> Self {
        Self {
            positions: Vec::new(),
            fills: Vec::new(),
            equity: balance,
            balance,
            max_equity: balance,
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

    /// Place a market order -> immediately creates a position.
    pub fn place_market(&mut self, id: &str, symbol: &str, side: Side, lots: f64, bid: f64, ask: f64) {
        let price = bt_core::market_fill_price(bid, ask, side, self.slippage);
        let commission = lots * self.commission_per_lot;
        self.balance -= commission;
        self.positions.push(Position {
            id: id.into(),
            symbol: symbol.into(),
            side,
            lots,
            entry: price,
            stop_loss: None,
            take_profit: None,
            open_time_ms: 0,
            contract_size: 100000.0,
        });
        self.fills.push(Fill {
            order_id: id.into(),
            symbol: symbol.into(),
            side,
            qty: lots,
            price,
            time_ms: 0,
        });
    }

    /// Process one bar: check SL/TP on all positions, update equity.
    /// Returns closes that occurred.
    pub fn apply_bar(&mut self, bar: &Bar) -> Vec<(String, f64)> {
        let mut closed: Vec<(String, f64)> = Vec::new();
        let mut remaining = Vec::new();

        for pos in self.positions.drain(..) {
            match bt_core::check_sl_tp(&pos, bar) {
                bt_core::BarOutcome::Open => {
                    remaining.push(pos);
                }
                bt_core::BarOutcome::StopHit { price, .. }
                | bt_core::BarOutcome::TakeProfitHit { price, .. } => {
                    let pnl = bt_core::realized_pnl(pos.entry, price, pos.side, pos.lots, pos.contract_size);
                    let commission = pos.lots * self.commission_per_lot;
                    let net = pnl - commission;
                    self.balance += net;
                    self.equity = self.balance;
                    closed.push((pos.id.clone(), net));
                }
            }
        }
        self.positions = remaining;

        // Floating P&L contributes to equity for drawdown tracking.
        let floating: f64 = self.positions.iter().map(|p| bt_core::floating_pnl(p, bar.close)).sum();
        self.equity = self.balance + floating;
        if self.equity > self.max_equity {
            self.max_equity = self.equity;
        }

        closed
    }

    /// Max drawdown from peak equity.
    pub fn max_drawdown(&self) -> f64 {
        if self.max_equity > 0.0 {
            (self.max_equity - self.equity) / self.max_equity * 100.0
        } else {
            0.0
        }
    }

    /// Total open positions count.
    pub fn open_count(&self) -> usize {
        self.positions.len()
    }
}

/// Batch sweep: run an engine over the same bar history for many parameter sets,
/// in parallel via rayon. Returns (param_tag, final_equity) pairs.
pub fn sweep<F>(bars: &[Bar], params: Vec<(String, F)>) -> Vec<(String, f64)>
where
    F: Fn(&mut Engine, &Bar) + Send + Sync + Copy,
{
    params
        .into_par_iter()
        .map(|(tag, f)| {
            let mut engine = Engine::new(10000.0);
            for bar in bars {
                f(&mut engine, bar);
                engine.apply_bar(bar);
            }
            (tag, engine.equity)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_replay() {
        let mut engine = Engine::new(10000.0);
        engine.place_market("o1", "EURUSD", Side::Buy, 1.0, 1.0800, 1.0801);
        let bar = Bar {
            time_ms: 1,
            open: 1.0800,
            high: 1.0900,
            low: 1.0700,
            close: 1.0850,
            volume: 100.0,
        };
        let closed = engine.apply_bar(&bar);
        // TP not set, SL not set -> stays open
        assert_eq!(closed.len(), 0);
        assert_eq!(engine.open_count(), 1);
    }

    #[test]
    fn sweep_runs() {
        let bars: Vec<Bar> = (0..5)
            .map(|i| Bar {
                time_ms: i * 1000,
                open: 1.0,
                high: 1.01,
                low: 0.99,
                close: 1.005,
                volume: 10.0,
            })
            .collect();
        let f = |_e: &mut Engine, _b: &Bar| {};
        let params = vec![("a".into(), f), ("b".into(), f)];
        let out = sweep(&bars, params);
        assert_eq!(out.len(), 2);
    }
}
