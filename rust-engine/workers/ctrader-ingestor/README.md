# cTrader Ingestor

Fetches historical market data from Pepperstone cTrader Open API and writes CanonicalBar Parquet partitions compatible with `bt-data`.

## Setup

1. **Get cTrader Open API credentials:**
   - Create a Pepperstone cTrader account
   - Register an application at https://ctrader.com/open-api
   - Get `client_id`, `client_secret`, and `access_token`

2. **Get protobuf definitions:**
   ```bash
   git clone https://github.com/ctrader/open-api.git
   cp open-api/protobuf/*.proto proto/
   ```

3. **Build:**
   ```bash
   cargo build --release
   ```

## Usage

```bash
# Set environment variables
export CTRADER_ACCESS_TOKEN="your-oauth2-access-token"
export CTRADER_ACCOUNT_ID="12345678"

# Run ingestor
cargo run --release -- \
  --host demo.ctrader.com \
  --port 5035 \
  --symbols EURUSD,GBPUSD,AUDUSD,GBPJPY,XAUUSD \
  --timeframe H1 \
  --start 2020-01-01 \
  --end 2024-01-01 \
  --output data \
  --concurrency 3
```

## Arguments

| Argument | Description | Default |
|----------|-------------|---------|
| `--host` | cTrader Open API host | `demo.ctrader.com` |
| `--port` | cTrader Open API port | `5035` |
| `--access-token` | OAuth2 access token | `$CTRADER_ACCESS_TOKEN` |
| `--account-id` | cTrader account ID | `$CTRADER_ACCOUNT_ID` |
| `--symbols` | Comma-separated symbols | `EURUSD,GBPUSD,AUDUSD,GBPJPY,XAUUSD` |
| `--timeframe` | M1,M5,M15,M30,H1,H4,D1,W1,MN1 | `H1` |
| `--start` | Start date (YYYY-MM-DD) | required |
| `--end` | End date (YYYY-MM-DD) | required |
| `--output` | Output directory for Parquet | `data` |
| `--concurrency` | Max concurrent downloads | `3` |

## Output Format

Writes Parquet files to:
```
data/
└── fx/
    └── EURUSD/
        └── 2024/
            └── 01/
                └── part-000.parquet
```

Schema (compatible with `bt-data`):
```rust
symbol, asset_class, ts_utc_ms,
bid_open, bid_high, bid_low, bid_close,
ask_open, ask_high, ask_low, ask_close,
volume, source, flags
```

## Environment Variables

| Variable | Description |
|----------|-------------|
| `CTRADER_ACCESS_TOKEN` | OAuth2 access token from cTrader Open API |
| `CTRADER_ACCOUNT_ID` | cTrader account ID (ctidTraderAccountId) |

## Getting Access Token

1. Register app at https://ctrader.com/open-api
2. Get `client_id` and `client_secret`
3. Exchange for access token:
   ```bash
   curl -X POST https://demo.ctrader.com/api/v2/oauth2/token \
     -d grant_type=client_credentials \
     -d client_id=YOUR_CLIENT_ID \
     -d client_secret=YOUR_CLIENT_SECRET
   ```

## Protobuf Generation

The build script compiles `.proto` files from the `proto/` directory using `prost-build`.

To update proto definitions:
```bash
git clone https://github.com/ctrader/open-api.git
cp open-api/protobuf/*.proto proto/
cargo build
```