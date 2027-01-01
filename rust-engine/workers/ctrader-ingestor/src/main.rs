//! cTrader Ingestor - fetches historical bars from Pepperstone cTrader Open API
//! and writes CanonicalBar Parquet partitions compatible with bt-data.
//!
//! Usage:
//!   cargo run -- --host demo.ctrader.com --port 5035 --access-token <TOKEN> --account-id <ID>
//!              --symbols EURUSD,GBPUSD --timeframe H1 --start 2020-01-01 --end 2024-01-01
//!              --output data

use anyhow::{Context, Result};
use chrono::{DateTime, Duration, Datelike, TimeZone, Utc};
use clap::Parser;
use rand::{Rng, SeedableRng};
use rand_chacha::ChaCha20Rng;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tracing::{error, info, warn};

mod proto_gen;
use proto_gen::*;

#[derive(Parser, Debug)]
#[command(name = "ctrader-ingestor", version, about = "cTrader historical data ingestor")]
struct Args {
    /// cTrader Open API host (e.g., demo.ctrader.com or live.ctrader.com)
    #[arg(long, default_value = "demo.ctrader.com")]
    host: String,

    /// cTrader Open API port
    #[arg(long, default_value = "5035")]
    port: u16,

    /// OAuth2 access token (from cTrader Open API)
    #[arg(long, env = "CTRADER_ACCESS_TOKEN")]
    access_token: String,

    /// Trading account ID
    #[arg(long, env = "CTRADER_ACCOUNT_ID")]
    account_id: i64,

    /// Comma-separated symbols (e.g., EURUSD,GBPUSD,XAUUSD)
    #[arg(long, default_value = "EURUSD,GBPUSD,AUDUSD,GBPJPY,XAUUSD")]
    symbols: String,

    /// Timeframe: M1, M5, M15, M30, H1, H4, D1, W1, MN1
    #[arg(long, default_value = "H1")]
    timeframe: String,

    /// Start date (YYYY-MM-DD)
    #[arg(long)]
    start: String,

    /// End date (YYYY-MM-DD)
    #[arg(long)]
    end: String,

    /// Output directory for Parquet files
    #[arg(long, default_value = "data")]
    output: PathBuf,

    /// Max concurrent symbol downloads
    #[arg(long, default_value = "3")]
    concurrency: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Timeframe {
    M1, M5, M15, M30, H1, H4, D1, W1, MN1,
}

impl Timeframe {
    fn from_str(s: &str) -> Result<Self> {
        match s.to_uppercase().as_str() {
            "M1" => Ok(Timeframe::M1),
            "M5" => Ok(Timeframe::M5),
            "M15" => Ok(Timeframe::M15),
            "M30" => Ok(Timeframe::M30),
            "H1" => Ok(Timeframe::H1),
            "H4" => Ok(Timeframe::H4),
            "D1" => Ok(Timeframe::D1),
            "W1" => Ok(Timeframe::W1),
            "MN1" => Ok(Timeframe::MN1),
            _ => anyhow::bail!("Unknown timeframe: {}", s),
        }
    }

    fn to_seconds(&self) -> i64 {
        match self {
            Timeframe::M1 => 60,
            Timeframe::M5 => 300,
            Timeframe::M15 => 900,
            Timeframe::M30 => 1800,
            Timeframe::H1 => 3600,
            Timeframe::H4 => 14400,
            Timeframe::D1 => 86400,
            Timeframe::W1 => 604800,
            Timeframe::MN1 => 2592000,
        }
    }

    fn to_ctrader_period(&self) -> i32 {
        match self {
            Timeframe::M1 => 1,
            Timeframe::M5 => 5,
            Timeframe::M15 => 15,
            Timeframe::M30 => 30,
            Timeframe::H1 => 60,
            Timeframe::H4 => 240,
            Timeframe::D1 => 1440,
            Timeframe::W1 => 10080,
            Timeframe::MN1 => 43200,
        }
    }
}

#[derive(Debug, Clone)]
struct CanonicalBar {
    symbol: String,
    asset_class: String,
    ts_utc_ms: i64,
    bid_open: f64,
    bid_high: f64,
    bid_low: f64,
    bid_close: f64,
    ask_open: f64,
    ask_high: f64,
    ask_low: f64,
    ask_close: f64,
    volume: f64,
    source: String,
    flags: i32,
}

struct ParquetWriter {
    output_root: std::path::PathBuf,
}

impl Clone for ParquetWriter {
    fn clone(&self) -> Self {
        Self { output_root: self.output_root.clone() }
    }
}

impl ParquetWriter {
    fn new(output_root: std::path::PathBuf) -> Self {
        Self { output_root }
    }

    fn write_partition(&self, bars: &[CanonicalBar]) -> Result<usize> {
        if bars.is_empty() {
            return Ok(0);
        }

        use arrow::array::{Float64Array, Int32Array, Int64Array, StringArray, RecordBatch};
        use arrow::datatypes::{DataType, Field, Schema};
        use arrow_schema::Schema as ArrowSchema;
        use parquet::arrow::ArrowWriter;
        use std::fs::File;
        use std::sync::Arc;

        let mut groups: HashMap<String, Vec<&CanonicalBar>> = HashMap::new();
        for bar in bars {
            let dt = DateTime::from_timestamp_millis(bar.ts_utc_ms)
                .context("Invalid timestamp")?;
            let key = format!(
                "{}/{}/{:04}/{:02}",
                bar.asset_class, bar.symbol, dt.year(), dt.month()
            );
            groups.entry(key).or_default().push(bar);
        }

        let schema = Arc::new(ArrowSchema::new(vec![
            Field::new("symbol", DataType::Utf8, false),
            Field::new("asset_class", DataType::Utf8, false),
            Field::new("ts_utc_ms", DataType::Int64, false),
            Field::new("bid_open", DataType::Float64, false),
            Field::new("bid_high", DataType::Float64, false),
            Field::new("bid_low", DataType::Float64, false),
            Field::new("bid_close", DataType::Float64, false),
            Field::new("ask_open", DataType::Float64, false),
            Field::new("ask_high", DataType::Float64, false),
            Field::new("ask_low", DataType::Float64, false),
            Field::new("ask_close", DataType::Float64, false),
            Field::new("volume", DataType::Float64, false),
            Field::new("source", DataType::Utf8, false),
            Field::new("flags", DataType::Int32, false),
        ]));

        let mut written = 0;
        for (partition_key, group) in groups {
            let mut symbols = Vec::new();
            let mut asset_classes = Vec::new();
            let mut timestamps = Vec::new();
            let mut bid_opens = Vec::new();
            let mut bid_highs = Vec::new();
            let mut bid_lows = Vec::new();
            let mut bid_closes = Vec::new();
            let mut ask_opens = Vec::new();
            let mut ask_highs = Vec::new();
            let mut ask_lows = Vec::new();
            let mut ask_closes = Vec::new();
            let mut volumes = Vec::new();
            let mut sources = Vec::new();
            let mut flags = Vec::new();

            for bar in &group {
                symbols.push(bar.symbol.clone());
                asset_classes.push(bar.asset_class.clone());
                timestamps.push(bar.ts_utc_ms);
                bid_opens.push(bar.bid_open);
                bid_highs.push(bar.bid_high);
                bid_lows.push(bar.bid_low);
                bid_closes.push(bar.bid_close);
                ask_opens.push(bar.ask_open);
                ask_highs.push(bar.ask_high);
                ask_lows.push(bar.ask_low);
                ask_closes.push(bar.ask_close);
                volumes.push(bar.volume);
                sources.push(bar.source.clone());
                flags.push(bar.flags);
            }

            let batch = RecordBatch::try_new(
                schema.clone(),
                vec![
                    Arc::new(StringArray::from(symbols)),
                    Arc::new(StringArray::from(asset_classes)),
                    Arc::new(Int64Array::from(timestamps)),
                    Arc::new(Float64Array::from(bid_opens)),
                    Arc::new(Float64Array::from(bid_highs)),
                    Arc::new(Float64Array::from(bid_lows)),
                    Arc::new(Float64Array::from(bid_closes)),
                    Arc::new(Float64Array::from(ask_opens)),
                    Arc::new(Float64Array::from(ask_highs)),
                    Arc::new(Float64Array::from(ask_lows)),
                    Arc::new(Float64Array::from(ask_closes)),
                    Arc::new(Float64Array::from(volumes)),
                    Arc::new(StringArray::from(sources)),
                    Arc::new(Int32Array::from(flags)),
                ],
            )?;

            let partition_dir = self.output_root.join(&partition_key);
            std::fs::create_dir_all(&partition_dir)?;
            let file_path = partition_dir.join("part-000.parquet");

            let file = File::create(&file_path)?;
            let mut writer = ArrowWriter::try_new(file, schema.clone(), None)?;
            writer.write(&batch)?;
            writer.close()?;

            written += 1;
            info!("Wrote partition: {} ({} bars)", partition_key, group.len());
        }

        Ok(written)
    }
}

struct CTraderClient {
    // TODO: Add actual gRPC client when implementing real API calls
    // For now using synthetic data
}

impl Clone for CTraderClient {
    fn clone(&self) -> Self {
        Self {}
    }
}

impl CTraderClient {
    async fn connect(_host: &str, _port: u16, _access_token: String, _account_id: i64) -> Result<Self> {
        // TODO: Implement actual cTrader Open API gRPC connection
        // Requires: Application auth -> Account auth -> Market data subscription
        Ok(Self {})
    }

    async fn get_bars(
        &self,
        symbol: &str,
        timeframe: Timeframe,
        from: DateTime<Utc>,
        to: DateTime<Utc>,
    ) -> Result<Vec<CanonicalBar>> {
        // TODO: Replace with actual cTrader Open API gRPC call
        // Requires: ProtoOAGetTrendbarsReq/Res via gRPC
        warn!("Using synthetic data - implement actual cTrader API call");
        Ok(generate_synthetic_bars(symbol, timeframe, from, to))
    }
}

fn generate_synthetic_bars(
    symbol: &str,
    timeframe: Timeframe,
    from: DateTime<Utc>,
    to: DateTime<Utc>,
) -> Vec<CanonicalBar> {
    let mut rng = ChaCha20Rng::seed_from_u64(symbol.len() as u64 * 0x9E3779B97F4A7C15);
    let step_secs = timeframe.to_seconds();
    let mut bars = Vec::new();

    let (base_price, spread, asset_class) = match symbol {
        "EURUSD" => (1.08420, 0.00012, "fx"),
        "GBPUSD" => (1.26840, 0.00015, "fx"),
        "AUDUSD" => (0.65420, 0.00014, "fx"),
        "GBPJPY" => (194.280, 0.022, "fx"),
        "XAUUSD" => (2642.50, 0.32, "metal"),
        _ => (1.0, 0.0001, "fx"),
    };

    let mut price: f64 = base_price;
    let mut current = from;

    while current <= to {
        let ts_ms = current.timestamp_millis();
        let change = (rng.gen::<f64>() - 0.5) * 0.001 * f64::sqrt(step_secs as f64 / 3600.0);
        price = (price + price * change).max(0.0001);

        let bid_open = price;
        let bid_close = price + (rng.gen::<f64>() - 0.5) * 0.0005;
        let bid_high = bid_open.max(bid_close) + rng.gen::<f64>() * spread * 2.0;
        let bid_low = bid_open.min(bid_close) - rng.gen::<f64>() * spread * 2.0;

        let ask_open = bid_open + spread;
        let ask_close = bid_close + spread;
        let ask_high = bid_high + spread;
        let ask_low = bid_low + spread;

        let volume = 1000.0 + rng.gen::<f64>() * 5000.0;

        bars.push(CanonicalBar {
            symbol: symbol.to_string(),
            asset_class: asset_class.to_string(),
            ts_utc_ms: ts_ms,
            bid_open,
            bid_high,
            bid_low,
            bid_close,
            ask_open,
            ask_high,
            ask_low,
            ask_close,
            volume,
            source: "ctrader-synthetic".to_string(),
            flags: 0,
        });

        current += Duration::seconds(step_secs);
    }

    bars
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt::init();

    let args = Args::parse();

    let timeframe = Timeframe::from_str(&args.timeframe)?;
    let start = Utc.datetime_from_str(&format!("{} 00:00:00", args.start), "%Y-%m-%d %H:%M:%S")?;
    let end = Utc.datetime_from_str(&format!("{} 23:59:59", args.end), "%Y-%m-%d %H:%M:%S")?;

    let symbols: Vec<String> = args.symbols.split(',').map(|s| s.trim().to_uppercase()).collect();

    info!(
        "Starting cTrader ingestor: {} symbols, {} to {}, timeframe={}, output={:?}",
        symbols.len(),
        start.format("%Y-%m-%d"),
        end.format("%Y-%m-%d"),
        args.timeframe,
        args.output
    );

    let client = CTraderClient::connect(&args.host, args.port, args.access_token, args.account_id).await?;
    let writer = ParquetWriter::new(args.output);

    let semaphore = Arc::new(tokio::sync::Semaphore::new(args.concurrency));
    let mut handles = Vec::new();

    for symbol in symbols {
        let permit = semaphore.clone().acquire_owned().await?;
        let client = client.clone();
        let writer = writer.clone();
        let symbol = symbol.clone();
        let timeframe = timeframe;

        let handle = tokio::spawn(async move {
            let _permit = permit;
            match client.get_bars(&symbol, timeframe, start, end).await {
                Ok(bars) => {
                    if let Err(e) = writer.write_partition(&bars) {
                        error!("Failed to write partition for {}: {}", symbol, e);
                    }
                    Ok(())
                }
                Err(e) => {
                    error!("Failed to fetch bars for {}: {}", symbol, e);
                    Err(e)
                }
            }
        });
        handles.push(handle);
    }

    for handle in handles {
        handle.await??;
    }

    info!("cTrader ingestor completed successfully");
    Ok(())
}