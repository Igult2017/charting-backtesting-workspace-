# Multi-Asset Backtesting Platform

A complete backtesting workspace with Rust execution engine, Python data pipeline, JForex SDK Java ingestor, and React + openalgo-charts frontend.

## Architecture

```
Phase 1 - Data Pipeline (Python)         data-pipeline/
Phase 2 - Rust Engine (Cargo workspace)  rust-engine/
Phase 3 - React Frontend                 src/
Phase 4 - Analytics & Deployment         analytics/, docker-compose.yml
```

## Quick Start

### Frontend (React + openalgo-charts)

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # Production build + auto-push to GitHub
npm run typecheck    # TypeScript check
```

Features:
- Jost font family, clean institutional dark theme
- Canvas chart via openalgo-charts (candles, hollow, line, area)
- Drawing rail (crosshair, trendline, fib, order block, magnet mode)
- Watchlist with quick order ticket
- Strategy backtest panel (EMA crossover, configurable parameters)
- Backtest results: net P&L, max drawdown, win rate, profit factor, trades table
- Results panel shows recent trades with P&L and R-multiples

### Rust Engine

```bash
cd rust-engine
cargo build --release
cargo test
cargo run -p bt-engine --bin bt-bench   # Benchmark: bars/sec/core
```

Crates:
- `bt-core` - Bar, Order, Position, Fill types, SL/TP resolution, P&L, equity tracker
- `bt-data` - JSONL/CSV bar reader, binary-search seek, time-window
- `bt-strategy` - Signal DSL, Rule trait, EMA crossover strategy, signal evaluation
- `bt-engine` - Multi-symbol backtest engine, strategy runner, correct drawdown, risk sizing
- `bt-analytics` - Win rate, profit factor, expectancy (R), MAE/MFE, session splits
- `bt-server` - Axum HTTP/WebSocket API (sessions, history, runs, replay)

### Data Pipeline (Python)

```bash
python -m data-pipeline.pipeline EURUSD GBPUSD XAUUSD
```

Generates seeded synthetic CanonicalBar history, validates price integrity, writes partitioned Parquet:
```
data/{asset_class}/{symbol}/{year}/{month}/part-000.parquet
```

### JForex SDK Ingestor (Java)

```bash
cd rust-engine/workers/jforex-ingestor
mvn package
java -cp target/jforex-ingestor-1.0.0.jar:target/lib/* com.dtb.ingestor.JForexIngestor --root data
```

Requires JDK 21+ and JForex 4 SDK (jforex-api-4.9.8.jar in libs/). Falls back to synthetic seed when no live JForex connection.

### Analytics (Python)

```bash
python -c "
from analytics.metrics import compute, Trade, Session
from analytics.export import export_trades_csv, export_manifest
"
```

Single-pass metrics (win rate, profit factor, expectancy R, max drawdown, session P&L) that mirror bt-analytics (Rust).

### Docker Deployment

```bash
docker compose up --build
```

Services: bt-server (Rust Axum API), frontend (Nginx + React), postgres:16, jforex-ingestor (placeholder).

## Key Design Decisions

- **SL/TP ambiguity**: When both stop and target wicks touch on the same bar, resolution is marked `Ambiguous` and stop is taken first (conservative).
- **Drawdown**: Computed from running peak equity, not per-bar. Historical max drawdown is tracked correctly.
- **Data**: JSONL/CSV reader in Rust (Parquet reader via Python pipeline). CSV import supported for user data.
- **Strategy**: EMA crossover DSL with Rule trait; extensible to custom strategies.

## Repository Auto-Push

`npm run build` triggers `scripts/push-after-build.ps1` which commits and pushes to `origin/main`.

## License

MIT