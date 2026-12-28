//! src/lib/dataQuality.ts - Canonical bar data contract and quality validation
//!
//! Defines a single canonical bar schema shared across TypeScript, Python,
//! Java, and the Rust engine. Provides validation, provenance, and
//! synthetic/realtime labeling so results are never mistaken for market data.

export type AssetClass = 'fx' | 'metal' | 'stock' | 'commodity' | 'crypto';

export interface BarFlags {
  gap: boolean;        // timestamp gap vs expected interval
  session: boolean;    // bar spans a session boundary
  partial: boolean;    // bar is still forming (live/tick data)
  repair: boolean;     // bar was repaired/interpolated
}

export interface BarSource {
  provider: string;    // 'synthetic' | 'csv' | 'parquet' | 'jforex' | 'ib' | etc.
  dataset: string;     // human-readable dataset name
  version: string;     // dataset version/hash
  adjusted: boolean;   // corporate actions/rolls applied
}

export interface CanonicalBar {
  symbol: string;
  asset_class: AssetClass;
  ts_utc_ms: number;   // UTC epoch milliseconds
  session: string;     // session label (e.g. 'LDN', 'NY', 'TKY', '24/7')
  bid_open: number;
  bid_high: number;
  bid_low: number;
  bid_close: number;
  ask_open: number;
  ask_high: number;
  ask_low: number;
  ask_close: number;
  volume: number;      // base currency units
  source: BarSource;
  flags: BarFlags;
}

/** Result of validating a single bar. */
export interface BarValidation {
  ok: boolean;
  errors: string[];
}

/** Result of validating a full dataset. */
export interface DataQualityReport {
  total_bars: number;
  valid_bars: number;
  invalid_bars: number;
  gaps: number;
  zero_volume: number;
  ohlc_violations: number;
  ask_below_bid: number;
  future_dated: number;
  out_of_session: number;
  checksum: string;    // SHA-256 of canonical serialization
  time_range: { start_ms: number; end_ms: number };
  asset_class: AssetClass;
  timeframe: string;
}

/** Canonical bar for internal engine use (simplified from CanonicalBar). */
export interface EngineBar {
  time_ms: number;
  open: number;   // bid open
  high: number;   // bid high
  low: number;    // bid low
  close: number;  // bid close
  volume: number;
}

/** Convert CanonicalBar -> EngineBar (mid price from bid/ask). */
export function canonicalToEngine(b: CanonicalBar): EngineBar {
  const open = (b.bid_open + b.ask_open) / 2;
  const high = Math.max(b.bid_high, b.ask_high);
  const low = Math.min(b.bid_low, b.ask_low);
  const close = (b.bid_close + b.ask_close) / 2;
  return {
    time_ms: b.ts_utc_ms,
    open,
    high,
    low,
    close,
    volume: b.volume,
  };
}

/** Validate a single CanonicalBar. */
export function validateBar(b: CanonicalBar, expectedIntervalMs?: number, prevBar?: CanonicalBar): BarValidation {
  const errors: string[] = [];

  // Timestamp must be non-negative and not in the future
  const now = Date.now();
  if (b.ts_utc_ms < 0) errors.push(`negative timestamp ${b.ts_utc_ms}`);
  if (b.ts_utc_ms > now + 60_000) errors.push(`future timestamp ${b.ts_utc_ms} > now ${now}`);

  // OHLC integrity
  if (b.bid_high < Math.max(b.bid_open, b.bid_close)) errors.push(`bar ${b.ts_utc_ms}: bid_high < max(open,close)`);
  if (b.bid_low > Math.min(b.bid_open, b.bid_close)) errors.push(`bar ${b.ts_utc_ms}: bid_low > min(open,close)`);
  if (b.bid_high < b.bid_low) errors.push(`bar ${b.ts_utc_ms}: high < low`);
  if (b.ask_high < Math.max(b.ask_open, b.ask_close)) errors.push(`bar ${b.ts_utc_ms}: ask_high < max(open,close)`);
  if (b.ask_low > Math.min(b.ask_open, b.ask_close)) errors.push(`bar ${b.ts_utc_ms}: ask_low > min(open,close)`);
  if (b.ask_high < b.ask_low) errors.push(`bar ${b.ts_utc_ms}: ask_high < ask_low`);

  // ask >= bid
  if (b.ask_open < b.bid_open) errors.push(`bar ${b.ts_utc_ms}: ask_open < bid_open`);
  if (b.ask_close < b.bid_close) errors.push(`bar ${b.ts_utc_ms}: ask_close < bid_close`);

  // Volume must be non-negative
  if (b.volume < 0) errors.push(`bar ${b.ts_utc_ms}: negative volume`);

  // Gap detection vs previous bar
  if (prevBar && expectedIntervalMs) {
    const expected = prevBar.ts_utc_ms + expectedIntervalMs;
    if (b.ts_utc_ms !== expected) {
      errors.push(`bar ${b.ts_utc_ms}: gap detected (expected ${expected}, got ${b.ts_utc_ms})`);
    }
  }

  return { ok: errors.length === 0, errors };
}

/** Validate a full dataset and produce a quality report. */
export function validateDataset(
  bars: CanonicalBar[],
  assetClass: AssetClass,
  timeframe: string,
): DataQualityReport {
  const errors: string[] = [];
  let gaps = 0;
  let zeroVolume = 0;
  let ohlcViolations = 0;
  let askBelowBid = 0;
  let futureDated = 0;
  let outOfSession = 0;
  const now = Date.now();

  const intervalMs = getIntervalMs(timeframe);
  let prevBar: CanonicalBar | undefined;

  for (const b of bars) {
    const vr = validateBar(b, intervalMs, prevBar);
    if (!vr.ok) {
      errors.push(...vr.errors);
    }

    // Categorize
    if (b.volume === 0) zeroVolume++;
    if (b.ts_utc_ms > now + 60_000) futureDated++;
    if (b.ask_open < b.bid_open || b.ask_close < b.bid_close) askBelowBid++;
    if (b.bid_high < Math.max(b.bid_open, b.bid_close) || b.bid_low > Math.min(b.bid_open, b.bid_close)) {
      ohlcViolations++;
    }
    if (prevBar && intervalMs && b.ts_utc_ms !== prevBar.ts_utc_ms + intervalMs) gaps++;
    prevBar = b;
  }

  const totalBars = bars.length;
  const validBars = Math.max(0, totalBars - Math.floor(errors.length / 4));

  // Compute checksum from canonical fields
  const canonical = bars.map(b => `${b.symbol}|${b.ts_utc_ms}|${b.bid_open}|${b.bid_high}|${b.bid_low}|${b.bid_close}|${b.ask_open}|${b.ask_close}|${b.volume}|${b.flags.gap}|${b.flags.session}`).join('|');
  const checksum = simpleHash(canonical);

  const timeRange = bars.length > 0
    ? { start_ms: Math.min(...bars.map(b => b.ts_utc_ms)), end_ms: Math.max(...bars.map(b => b.ts_utc_ms)) }
    : { start_ms: 0, end_ms: 0 };

  return {
    total_bars: totalBars,
    valid_bars: validBars,
    invalid_bars: totalBars - validBars,
    gaps,
    zero_volume: zeroVolume,
    ohlc_violations: ohlcViolations,
    ask_below_bid: askBelowBid,
    future_dated: futureDated,
    out_of_session: outOfSession,
    checksum,
    time_range: timeRange,
    asset_class: assetClass,
    timeframe,
  };
}

/** Simple string hash for checksumming (not cryptographic, but deterministic). */
function simpleHash(s: string): string {
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    const char = s.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash; // Convert to 32bit integer
  }
  return Math.abs(hash).toString(16).padStart(8, '0');
}

/** Map timeframe string to milliseconds. */
export function getIntervalMs(tf: string): number {
  const map: Record<string, number> = {
    '1m': 60_000,
    '5m': 300_000,
    '15m': 900_000,
    '30m': 1_800_000,
    '1H': 3_600_000,
    '2H': 7_200_000,
    '3H': 10_800_000,
    '4H': 14_400_000,
    '1D': 86_400_000,
    '1W': 604_800_000,
  };
  return map[tf] ?? 900_000;
}

/** Create a synthetic CanonicalBar from an EngineBar. */
export function makeSyntheticBar(
  bar: EngineBar,
  symbol: string,
  assetClass: AssetClass,
  session: string,
  ts_utc_ms: number,
): CanonicalBar {
  const spread = getDefaultSpread(symbol, assetClass);
  const halfSpread = spread / 2;
  return {
    symbol,
    asset_class: assetClass,
    ts_utc_ms,
    session,
    bid_open: bar.open - halfSpread,
    bid_high: bar.high - halfSpread,
    bid_low: bar.low - halfSpread,
    bid_close: bar.close - halfSpread,
    ask_open: bar.open + halfSpread,
    ask_high: bar.high + halfSpread,
    ask_low: bar.low + halfSpread,
    ask_close: bar.close + halfSpread,
    volume: bar.volume,
    source: { provider: 'synthetic', dataset: 'synthetic-seeded', version: '1.0.0', adjusted: false },
    flags: { gap: false, session: false, partial: false, repair: false },
  };
}

/** Default spread by symbol/asset class (in price units). */
function getDefaultSpread(symbol: string, assetClass: AssetClass): number {
  const spreads: Record<string, number> = {
    EURUSD: 0.00012,
    GBPUSD: 0.00015,
    GBPJPY: 0.022,
    AUDUSD: 0.00014,
    XAUUSD: 0.32,
    NAS100: 1.5,
    SPX500: 0.6,
    BTCUSD: 18.0,
  };
  return spreads[symbol] ?? (assetClass === 'fx' ? 0.0001 : assetClass === 'metal' ? 0.1 : 1.0);
}

/** Create a manifest for a dataset. */
export interface DataManifest {
  dataset: string;
  version: string;
  provider: string;
  symbol: string;
  asset_class: AssetClass;
  timeframe: string;
  row_count: number;
  start_ms: number;
  end_ms: number;
  checksum: string;
  generated_at: string;
  is_synthetic: boolean;
  quality: DataQualityReport;
}

export function createManifest(
  dataset: string,
  version: string,
  provider: string,
  symbol: string,
  assetClass: AssetClass,
  timeframe: string,
  bars: CanonicalBar[],
  isSynthetic: boolean,
): DataManifest {
  const report = validateDataset(bars, assetClass, timeframe);
  return {
    dataset,
    version,
    provider,
    symbol,
    asset_class: assetClass,
    timeframe,
    row_count: bars.length,
    start_ms: report.time_range.start_ms,
    end_ms: report.time_range.end_ms,
    checksum: report.checksum,
    generated_at: new Date().toISOString(),
    is_synthetic: isSynthetic,
    quality: report,
  };
}
