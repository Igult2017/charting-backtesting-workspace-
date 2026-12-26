//! bt-bench: CLI benchmark for the bt-engine sweep runner.
//! Measures bars/second/core to validate the plan target (>=1,000,000 bars/sec/core).

use bt_engine::{Engine, sweep};
use bt_core::{Bar, Side};
use std::time::Instant;

fn build_history(count: usize) -> Vec<Bar> {
    (0..count)
        .map(|i| Bar {
            time_ms: i as i64 * 60_000,
            open: 1.0800 + (i as f64 * 0.0001),
            high: 1.0805 + (i as f64 * 0.0001),
            low: 1.0795 + (i as f64 * 0.0001),
            close: 1.0800 + (i as f64 * 0.0001),
            volume: 100.0,
        })
        .collect()
}

fn main() {
    let count: usize = std::env::var("BARS").ok().and_then(|v| v.parse().ok()).unwrap_or(1_000_000);
    let bars = build_history(count);

    let params = vec![
        ("default".to_string(), |e: &mut Engine, b: &Bar| {
            // A trivial strategy: place a buy on the first bar only
            if b.time_ms == 0 {
                e.place_market("o1", "EURUSD", Side::Buy, 1.0, b.close, b.close + 0.0001);
            }
        }),
    ];

    let start = Instant::now();
    let results = sweep(&bars, params);
    let elapsed = start.elapsed();

    let bars_per_sec = (count as f64) / elapsed.as_secs_f64();
    println!("bt-bench results");
    println!("  bars:        {}", count);
    println!("  elapsed:     {:.3} s", elapsed.as_secs_f64());
    println!("  bars/sec:    {:.0}", bars_per_sec);
    println!("  target:      >= 1,000,000 bars/sec/core");
    println!("  met:         {}", if bars_per_sec >= 1_000_000.0 { "YES" } else { "NO" });
    for (tag, equity) in results {
        println!("  sweep {} -> equity {:.2}", tag, equity);
    }
}
