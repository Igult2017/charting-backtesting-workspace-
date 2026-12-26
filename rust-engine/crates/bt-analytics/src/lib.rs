//! bt-analytics: single-pass metrics (R, expectancy, MAE/MFE, sessions, drawdown).

use bt_core::Side;

/// A completed trade with risk-adjusted metrics.
#[derive(Debug, Clone)]
pub struct Trade {
    pub id: String,
    pub symbol: String,
    pub side: Side,
    pub pnl: f64,        // account currency
    pub r_multiple: f64, // pnl / risk
    pub mae: f64,        // max adverse excursion (account currency, positive = adverse)
    pub mfe: f64,        // max favorable excursion (account currency, positive = favorable)
    pub session: Session,
    pub close_time_ms: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Session {
    Tokyo,
    London,
    NewYork,
    Overlap,
    Other,
}

/// Session from UTC hour (approx).
pub fn session_from_utc_hour(utc_hour: u32) -> Session {
    match utc_hour {
        0..=7 => Session::Tokyo,
        8..=16 => Session::London,
        13..=21 => Session::NewYork,
        _ => Session::Other,
    }
}

#[derive(Debug, Clone)]
pub struct Metrics {
    pub total_trades: usize,
    pub winning: usize,
    pub losing: usize,
    pub win_rate: f64,
    pub gross_profit: f64,
    pub gross_loss: f64,
    pub profit_factor: f64,
    pub expectancy_r: f64,
    pub total_pnl: f64,
    pub max_drawdown_pct: f64,
    pub avg_mae: f64,
    pub avg_mfe: f64,
    pub session_pnl: Vec<(Session, f64)>,
}

/// Single-pass computation of all metrics from a trade list.
pub fn compute(trades: &[Trade]) -> Metrics {
    let total = trades.len();
    let mut winning = 0usize;
    let mut losing = 0usize;
    let mut gross_profit = 0.0;
    let mut gross_loss = 0.0;
    let mut total_pnl = 0.0;
    let mut sum_r = 0.0;
    let mut sum_mae = 0.0;
    let mut sum_mfe = 0.0;
    let mut session_map: std::collections::HashMap<Session, f64> =
        std::collections::HashMap::new();
    let mut peak = 0.0f64;
    let mut running = 0.0f64;
    let mut max_dd = 0.0f64;

    for t in trades {
        total_pnl += t.pnl;
        sum_r += t.r_multiple;
        sum_mae += t.mae;
        sum_mfe += t.mfe;
        *session_map.entry(t.session).or_insert(0.0) += t.pnl;

        if t.pnl > 0.0 {
            winning += 1;
            gross_profit += t.pnl;
        } else if t.pnl < 0.0 {
            losing += 1;
            gross_loss += t.pnl.abs();
        }

        running += t.pnl;
        if running > peak {
            peak = running;
        }
        let dd = if peak > 0.0 { (peak - running) / peak * 100.0 } else { 0.0 };
        if dd > max_dd {
            max_dd = dd;
        }
    }

    let win_rate = if total > 0 { winning as f64 / total as f64 * 100.0 } else { 0.0 };
    let profit_factor = if gross_loss > 0.0 { gross_profit / gross_loss } else { 0.0 };
    let expectancy_r = if total > 0 { sum_r / total as f64 } else { 0.0 };
    let avg_mae = if total > 0 { sum_mae / total as f64 } else { 0.0 };
    let avg_mfe = if total > 0 { sum_mfe / total as f64 } else { 0.0 };

    let mut session_pnl: Vec<(Session, f64)> = session_map.into_iter().collect();
    session_pnl.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

    Metrics {
        total_trades: total,
        winning,
        losing,
        win_rate,
        gross_profit,
        gross_loss,
        profit_factor,
        expectancy_r,
        total_pnl,
        max_drawdown_pct: max_dd,
        avg_mae,
        avg_mfe,
        session_pnl,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compute_basic() {
        let trades = vec![
            Trade {
                id: "1".into(),
                symbol: "EURUSD".into(),
                side: Side::Buy,
                pnl: 100.0,
                r_multiple: 2.0,
                mae: 20.0,
                mfe: 120.0,
                session: Session::London,
                close_time_ms: 0,
            },
            Trade {
                id: "2".into(),
                symbol: "EURUSD".into(),
                side: Side::Sell,
                pnl: -50.0,
                r_multiple: -1.0,
                mae: 60.0,
                mfe: 10.0,
                session: Session::NewYork,
                close_time_ms: 0,
            },
        ];
        let m = compute(&trades);
        assert_eq!(m.total_trades, 2);
        assert_eq!(m.winning, 1);
        assert_eq!(m.losing, 1);
        assert!((m.win_rate - 50.0).abs() < 0.001);
        assert!((m.expectancy_r - 0.5).abs() < 0.001);
        assert!((m.profit_factor - 2.0).abs() < 0.001);
    }
}
