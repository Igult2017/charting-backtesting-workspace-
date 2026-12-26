//! bt-data: partition index + binary-search jump over historical bars.
//!
//! The Phase 1 pipeline writes CanonicalBar Parquet. bt-data's index layer
//! (seek / window) is toolchain-independent; the Parquet byte-decoder wires in
//! here once a stable arrow/parquet version is pinned. A newline-delimited JSON
//! reader is provided so the engine runs immediately against exported bars.

use bt_core::Bar;
use serde::Deserialize;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::Path;

/// One bar as exported to JSON-lines (time_ms in UTC ms).
#[derive(Deserialize)]
struct JsonBar {
    time_ms: i64,
    open: f64,
    high: f64,
    low: f64,
    close: f64,
    volume: f64,
}

/// Load bars from a newline-delimited JSON file, sorted by time.
pub fn load_jsonl<P: AsRef<Path>>(path: P) -> Result<Vec<Bar>, Box<dyn std::error::Error>> {
    let file = File::open(path)?;
    let reader = BufReader::new(file);
    let mut bars: Vec<Bar> = Vec::new();
    for line in reader.lines() {
        let line = line?;
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let j: JsonBar = serde_json::from_str(line)?;
        bars.push(Bar {
            time_ms: j.time_ms,
            open: j.open,
            high: j.high,
            low: j.low,
            close: j.close,
            volume: j.volume,
        });
    }
    bars.sort_by_key(|b| b.time_ms);
    Ok(bars)
}

/// Placeholder for the Parquet partition reader (CanonicalBar schema).
/// Returns an error directing to the parquet path until the decoder is wired.
pub fn load_partition<P: AsRef<Path>>(_path: P) -> Result<Vec<Bar>, Box<dyn std::error::Error>> {
    Err("Parquet reader not yet wired: use load_jsonl, or pin a stable arrow/parquet version and implement ColumnValue decoding here.".into())
}

/// Binary-search jump: first bar at or after `ts_ms`. Returns insertion index (== len) if past end.
pub fn seek(bars: &[Bar], ts_ms: i64) -> usize {
    match bars.binary_search_by(|b| b.time_ms.cmp(&ts_ms)) {
        Ok(i) => i,
        Err(i) => i,
    }
}

/// Time-windowed view: bars within [from_ms, to_ms).
pub fn window(bars: &[Bar], from_ms: i64, to_ms: i64) -> Vec<Bar> {
    let start = seek(bars, from_ms);
    let end = seek(bars, to_ms).min(bars.len());
    bars[start..end].to_vec()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seek_basic() {
        let bars: Vec<Bar> = (0..10)
            .map(|i| Bar {
                time_ms: i * 1000,
                open: 1.0,
                high: 1.0,
                low: 1.0,
                close: 1.0,
                volume: 1.0,
            })
            .collect();
        assert_eq!(seek(&bars, 0), 0);
        assert_eq!(seek(&bars, 5000), 5);
        assert_eq!(seek(&bars, 15000), 10);
    }

    #[test]
    fn window_basic() {
        let bars: Vec<Bar> = (0..10)
            .map(|i| Bar {
                time_ms: i * 1000,
                open: 1.0,
                high: 1.0,
                low: 1.0,
                close: 1.0,
                volume: 1.0,
            })
            .collect();
        let w = window(&bars, 2000, 7000);
        assert_eq!(w.len(), 5);
        assert_eq!(w[0].time_ms, 2000);
    }
}
