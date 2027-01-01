//! bt-data: data reader, partition index, binary-search jump over historical bars.
//! Reads JSONL bar files (produced by the pipeline / export) and CSV user imports.
//! Reads Parquet files from data pipeline.

use bt_core::Bar;
use serde::Deserialize;
use parquet::file::reader::FileReader;
use parquet::record::RowAccessor;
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

/// Load bars from a CSV file with header: time_ms,open,high,low,close,volume
pub fn load_csv<P: AsRef<Path>>(path: P) -> Result<Vec<Bar>, Box<dyn std::error::Error>> {
    let file = File::open(path)?;
    let reader = BufReader::new(file);
    let mut lines = reader.lines();
    // Skip header
    let _ = lines.next();
    let mut bars: Vec<Bar> = Vec::new();
    for line in lines {
        let line = line?;
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let parts: Vec<&str> = line.split(',').collect();
        if parts.len() < 6 {
            continue;
        }
        bars.push(Bar {
            time_ms: parts[0].parse()?,
            open: parts[1].parse()?,
            high: parts[2].parse()?,
            low: parts[3].parse()?,
            close: parts[4].parse()?,
            volume: parts[5].parse()?,
        });
    }
    bars.sort_by_key(|b| b.time_ms);
    Ok(bars)
}

/// Load bars from a Parquet file written by the Python pipeline.
/// The pipeline schema is: symbol, asset_class, ts_utc_ms, bid_open, bid_high,
/// bid_low, bid_close, ask_open, ask_high, ask_low, ask_close, volume, source, flags.
/// Bars use the midpoint of bid/ask for OHLC.
pub fn load_parquet<P: AsRef<Path>>(path: P) -> Result<Vec<Bar>, Box<dyn std::error::Error>> {
    let file = File::open(path)?;
    let reader = parquet::file::reader::SerializedFileReader::new(file)?;
    let mut bars: Vec<Bar> = Vec::new();

    let mut row_iter = reader.get_row_iter(None)?;
    while let Some(record) = row_iter.next() {
        let record = record?;
        let time_ms = record.get_long(2)?;
        let bid_open = record.get_double(3)?;
        let bid_high = record.get_double(4)?;
        let bid_low = record.get_double(5)?;
        let bid_close = record.get_double(6)?;
        let ask_open = record.get_double(7)?;
        let ask_high = record.get_double(8)?;
        let ask_low = record.get_double(9)?;
        let ask_close = record.get_double(10)?;
        let volume = record.get_double(11)?;

        let mid = |bid: f64, ask: f64| (bid + ask) / 2.0;
        bars.push(Bar {
            time_ms,
            open: mid(bid_open, ask_open),
            high: mid(bid_high, ask_high),
            low: mid(bid_low, ask_low),
            close: mid(bid_close, ask_close),
            volume,
        });
    }
    bars.sort_by_key(|b| b.time_ms);
    Ok(bars)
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

/// Load all bars from all .jsonl, .csv, and .parquet files under a directory tree, sorted by time.
pub fn load_partition_tree<P: AsRef<Path>>(root: P) -> Result<Vec<Bar>, Box<dyn std::error::Error>> {
    let mut all: Vec<Bar> = Vec::new();
    collect_data_files(root.as_ref(), &mut all)?;
    Ok(all)
}

fn collect_data_files(dir: &Path, out: &mut Vec<Bar>) -> Result<(), Box<dyn std::error::Error>> {
    if dir.is_dir() {
        for entry in std::fs::read_dir(dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.is_dir() {
                collect_data_files(&path, out)?;
            } else {
                let ext = path.extension().map_or(String::new(), |e| e.to_string_lossy().to_lowercase());
                if ext == "jsonl" {
                    let bars = load_jsonl(&path)?;
                    out.extend(bars);
                } else if ext == "csv" {
                    let bars = load_csv(&path)?;
                    out.extend(bars);
                } else if ext == "parquet" {
                    let bars = load_parquet(&path)?;
                    out.extend(bars);
                }
            }
        }
    }
    Ok(())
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

    #[test]
    fn loads_pipeline_parquet() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../data/fx/EURUSD/2026/12/part-000.parquet");
        if !path.exists() {
            return;
        }
        let bars = load_parquet(&path).expect("read pipeline parquet");
        assert!(!bars.is_empty());
        assert!(bars.windows(2).all(|w| w[0].time_ms < w[1].time_ms));
        assert!(bars.iter().all(|b| b.high >= b.low));
    }
}