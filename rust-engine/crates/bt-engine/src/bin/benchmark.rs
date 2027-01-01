//! bt-bench: CLI benchmark for the bt-engine sweep runner.
//! Measures bars/second/core to validate the plan target (>=1,000,000 bars/sec/core).

use bt_engine::{Engine, run_strategy};
use bt_core::{Bar};
use bt_strategy::EMACrossover;
use std::time::Instant;

fn build_history(count: usize) -> Vec<Bar> {
    (0..count)
        .map(|i| {
            let base = 1.0800 + (i as f64 * 0.0001);
            let spread = 0.0001;
            Bar {
                time_ms: i as i64 * 60_000,
                bid_open: base,
                bid_high: base + 0.0005,
                bid_low: base - 0.0005,
                bid_close: base,
                ask_open: base + spread,
                ask_high: base + spread + 0.0005,
                ask_low: base + spread - 0.0005,
                ask_close: base + spread,
                volume: 100.0,
            }
        })
        .collect()
}

fn main() {
    let count: usize = std::env::var("BARS").ok().and_then(|v| v.parse().ok()).unwrap_or(1_000_000);
    let bars = build_history(count);

    let strat = EMACrossover::new(20, 50, 1.0, 0.0001).with_stops(20.0, 40.0);

    let start = Instant::now();
    let mut engine = Engine::new(10000.0);
    run_strategy(&mut engine, "EURUSD", &strat, &bars);
    let elapsed = start.elapsed();

    let bars_per_sec = (count as f64) / elapsed.as_secs_f64();
    println!("bt-bench results");
    println!("  bars:        {}", count);
    println!("  elapsed:     {:.3} s", elapsed.as_secs_f64());
    println!("  bars/sec:    {:.0}", bars_per_sec);
    println!("  target:      >= 1,000,000 bars/sec/core");
    println!("  met:         {}", if bars_per_sec >= 1_000_000.0 { "YES" } else { "NO" });
    println!("  trades:      {}", engine.trades.len());
    println!("  equity:      {:.2}", engine.equity());
    println!("  max DD%:     {:.2}", engine.max_drawdown_pct());
}