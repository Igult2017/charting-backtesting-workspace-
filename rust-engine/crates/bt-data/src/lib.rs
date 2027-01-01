//! bt-data: data reader, partition index, binary-search jump over historical bars.
//! Reads JSONL bar files (produced by the pipeline / export) and CSV user imports.
//! Reads Parquet files from data pipeline.
//! Supports full bid/ask OHLC (10 prices) or legacy midpoint (4 prices) with automatic detection.

use bt_core::{Bar, NewsEvent};
use serde::Deserialize;
use parquet::file::reader::FileReader;
use parquet::record::RowAccessor;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::Path;

/// One bar as exported to JSON-lines (time_ms in UTC ms).
/// Supports both legacy midpoint format (open,high,low,close) and full bid/ask format.
#[derive(Deserialize)]
struct JsonBar {
    time_ms: i64,
    bid_open: Option<f64>,
    bid_high: Option<f64>,
    bid_low: Option<f64>,
    bid_close: Option<f64>,
    ask_open: Option<f64>,
    ask_high: Option<f64>,
    ask_low: Option<f64>,
    ask_close: Option<f64>,
    // Legacy midpoint fields (fallback)
    open: Option<f64>,
    high: Option<f64>,
    low: Option<f64>,
    close: Option<f64>,
    volume: f64,
}

/// Load bars from a newline-delimited JSON file, sorted by time.
/// Supports full bid/ask OHLC (bid_open, bid_high, bid_low, bid_close, ask_open, ask_high, ask_low, ask_close)
/// or legacy midpoint (open, high, low, close). Automatically detects format.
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
        
        // Check if full bid/ask data is present
        let has_bid_ask = j.bid_open.is_some() && j.bid_high.is_some() && j.bid_low.is_some() && j.bid_close.is_some()
            && j.ask_open.is_some() && j.ask_high.is_some() && j.ask_low.is_some() && j.ask_close.is_some();
        
        let bar = if has_bid_ask {
            // Full bid/ask format
            Bar {
                time_ms: j.time_ms,
                bid_open: j.bid_open.unwrap(),
                bid_high: j.bid_high.unwrap(),
                bid_low: j.bid_low.unwrap(),
                bid_close: j.bid_close.unwrap(),
                ask_open: j.ask_open.unwrap(),
                ask_high: j.ask_high.unwrap(),
                ask_low: j.ask_low.unwrap(),
                ask_close: j.ask_close.unwrap(),
                volume: j.volume,
            }
        } else {
            // Legacy midpoint format - compute bid/ask from spread
            let mid_open = j.open.unwrap_or(0.0);
            let mid_high = j.high.unwrap_or(0.0);
            let mid_low = j.low.unwrap_or(0.0);
            let mid_close = j.close.unwrap_or(0.0);
            let spread = (mid_high - mid_low) * 0.01; // Estimate spread from range
            Bar {
                time_ms: j.time_ms,
                bid_open: mid_open - spread / 2.0,
                bid_high: mid_high - spread / 2.0,
                bid_low: mid_low - spread / 2.0,
                bid_close: mid_close - spread / 2.0,
                ask_open: mid_open + spread / 2.0,
                ask_high: mid_high + spread / 2.0,
                ask_low: mid_low + spread / 2.0,
                ask_close: mid_close + spread / 2.0,
                volume: j.volume,
            }
        };
        bars.push(bar);
    }
    bars.sort_by_key(|b| b.time_ms);
    Ok(bars)
}

/// Load bars from a CSV file with header.
/// Supports two formats:
///   1. Legacy midpoint: time_ms,open,high,low,close,volume
///   2. Full bid/ask: time_ms,bid_open,bid_high,bid_low,bid_close,ask_open,ask_high,ask_low,ask_close,volume
/// Automatically detects format from header.
pub fn load_csv<P: AsRef<Path>>(path: P) -> Result<Vec<Bar>, Box<dyn std::error::Error>> {
    let file = File::open(path)?;
    let reader = BufReader::new(file);
    let mut lines = reader.lines();
    
    // Read and parse header
    let header = lines.next().ok_or("Empty CSV")??;
    let headers: Vec<&str> = header.split(',').map(|s| s.trim()).collect();
    
    // Detect format
    let has_bid_ask = headers.iter().any(|h| h.starts_with("bid_") || h.starts_with("ask_"));
    let has_midpoint = headers.iter().any(|h| *h == "open" || *h == "high" || *h == "low" || *h == "close");
    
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
        
        if has_bid_ask {
            // Full bid/ask format: time_ms,bid_open,bid_high,bid_low,bid_close,ask_open,ask_high,ask_low,ask_close,volume
            // Expected indices: 0=time, 1=bid_open, 2=bid_high, 3=bid_low, 4=bid_close, 5=ask_open, 6=ask_high, 7=ask_low, 8=ask_close, 9=volume
            let bar = Bar {
                time_ms: parts[0].parse()?,
                bid_open: parts[1].parse()?,
                bid_high: parts[2].parse()?,
                bid_low: parts[3].parse()?,
                bid_close: parts[4].parse()?,
                ask_open: parts[5].parse()?,
                ask_high: parts[6].parse()?,
                ask_low: parts[7].parse()?,
                ask_close: parts[8].parse()?,
                volume: parts[9].parse()?,
            };
            bars.push(bar);
        } else if has_midpoint {
            // Legacy midpoint format: time_ms,open,high,low,close,volume
            let mid_open: f64 = parts[1].parse()?;
            let mid_high: f64 = parts[2].parse()?;
            let mid_low: f64 = parts[3].parse()?;
            let mid_close: f64 = parts[4].parse()?;
            let spread = (mid_high - mid_low) * 0.01;
            let bar = Bar {
                time_ms: parts[0].parse()?,
                bid_open: mid_open - spread / 2.0,
                bid_high: mid_high - spread / 2.0,
                bid_low: mid_low - spread / 2.0,
                bid_close: mid_close - spread / 2.0,
                ask_open: mid_open + spread / 2.0,
                ask_high: mid_high + spread / 2.0,
                ask_low: mid_low + spread / 2.0,
                ask_close: mid_close + spread / 2.0,
                volume: parts[5].parse()?,
            };
            bars.push(bar);
        } else {
            continue; // Unknown format
        }
    }
    bars.sort_by_key(|b| b.time_ms);
    Ok(bars)
}

/// Load bars from a Parquet file written by the Python pipeline.
/// The pipeline schema is: symbol, asset_class, ts_utc_ms, bid_open, bid_high,
/// bid_low, bid_close, ask_open, ask_high, ask_low, ask_close, volume, source, flags.
/// Returns full bid/ask bars.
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

        bars.push(Bar {
            time_ms,
            bid_open,
            bid_high,
            bid_low,
            bid_close,
            ask_open,
            ask_high,
            ask_low,
            ask_close,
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

/// Load news events from a Parquet file.
/// Schema: ts_utc_ms, currency, impact, title, description, actual, forecast, previous, source
pub fn load_news<P: AsRef<Path>>(path: P) -> Result<Vec<NewsEvent>, Box<dyn std::error::Error>> {
    let file = File::open(path)?;
    let reader = parquet::file::reader::SerializedFileReader::new(file)?;
    let mut events: Vec<NewsEvent> = Vec::new();

    let mut row_iter = reader.get_row_iter(None)?;
    while let Some(record) = row_iter.next() {
        let record = record?;
        let ts_utc_ms = record.get_long(0)?;
        let currency = record.get_string(1)?.to_string();
        let impact = record.get_string(2)?.to_string();
        let title = record.get_string(3)?.to_string();
        let description = record.get_string(4)?.to_string();
        let actual = record.get_string(5)?.to_string();
        let forecast = record.get_string(6)?.to_string();
        let previous = record.get_string(7)?.to_string();
        let source = record.get_string(8)?.to_string();

        events.push(NewsEvent {
            ts_utc_ms,
            currency,
            impact,
            title,
            description,
            actual,
            forecast,
            previous,
            source,
        });
    }
    events.sort_by_key(|e| e.ts_utc_ms);
    Ok(events)
}

/// Load bars and news events from partition tree.
/// Returns (bars, news_events).
pub fn load_partition_tree_with_news<P: AsRef<Path>>(
    root: P,
    news_root: P,
) -> Result<(Vec<Bar>, Vec<NewsEvent>), Box<dyn std::error::Error>> {
    let mut bars: Vec<Bar> = Vec::new();
    collect_data_files(root.as_ref(), &mut bars)?;

    let mut news: Vec<NewsEvent> = Vec::new();
    if news_root.as_ref().exists() {
        collect_news_files(news_root.as_ref(), &mut news)?;
    }

    Ok((bars, news))
}

fn collect_news_files(dir: &Path, out: &mut Vec<NewsEvent>) -> Result<(), Box<dyn std::error::Error>> {
    if dir.is_dir() {
        for entry in std::fs::read_dir(dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.is_dir() {
                collect_news_files(&path, out)?;
            } else {
                let ext = path.extension().map_or(String::new(), |e| e.to_string_lossy().to_lowercase());
                if ext == "parquet" {
                    let events = load_news(&path)?;
                    out.extend(events);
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
                bid_open: 1.0,
                bid_high: 1.0,
                bid_low: 1.0,
                bid_close: 1.0,
                ask_open: 1.0,
                ask_high: 1.0,
                ask_low: 1.0,
                ask_close: 1.0,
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
                bid_open: 1.0,
                bid_high: 1.0,
                bid_low: 1.0,
                bid_close: 1.0,
                ask_open: 1.0,
                ask_high: 1.0,
                ask_low: 1.0,
                ask_close: 1.0,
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
        assert!(bars.iter().all(|b| b.bid_high >= b.bid_low));
        assert!(bars.iter().all(|b| b.ask_high >= b.ask_low));
    }
}