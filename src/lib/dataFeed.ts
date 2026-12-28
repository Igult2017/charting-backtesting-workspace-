import type { Bar, DataFeed, BarsRequest, UnsubscribeFn, SymbolMatch, SymbolSearchRequest } from 'openalgo-charts';
import { generateCandles, Candle, updateFormingCandle } from '../data/candles';
import { findSymbolOrDefault, Symbol } from '../data/symbols';
import { findTimeframeOrDefault, Timeframe } from '../data/timeframes';

/** Maps a local Candle to an openalgo-charts Bar. */
function candleToBar(c: Candle): Bar {
  return { time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume };
}

/** In-memory seeded feed. Regenerates history per symbol/timeframe on demand. */
export class BacktestDataFeed implements DataFeed {
  private cache = new Map<string, Candle[]>();

  get symbol(): string { return this._symbol; }
  private _symbol = 'EURUSD';
  private _timeframe: Timeframe = findTimeframeOrDefault('15m');

  setSymbol(symbolId: string): void {
    this._symbol = symbolId;
    this.cache.clear();
  }

  setTimeframe(tfId: string): void {
    this._timeframe = findTimeframeOrDefault(tfId);
    this.cache.clear();
  }

  private symbolObj(): Symbol { return findSymbolOrDefault(this._symbol); }
  private tfObj(): Timeframe { return this._timeframe; }

  private history(key: string): Candle[] {
    let cached = this.cache.get(key);
    if (!cached) {
      cached = generateCandles(this.symbolObj().id, this.tfObj().seconds, 220);
      this.cache.set(key, cached);
    }
    return cached;
  }

  async getBars(req: BarsRequest): Promise<Bar[]> {
    const key = `${req.symbol}|${req.interval}`;
    const candles = this.history(key);
    const from = req.from ?? 0;
    const to = req.to ?? Infinity;
    const filtered = candles.filter(c => c.time >= from && c.time <= to);
    const limit = req.countBack ?? filtered.length;
    return filtered.slice(-limit).map(candleToBar);
  }

  subscribeBars(_req: BarsRequest, onBar: (bar: Bar) => void): UnsubscribeFn {
    const symbol = this.symbolObj();
    const interval = setInterval(() => {
      const key = `${symbol.id}|${this.tfObj().id}`;
      const candles = this.history(key);
      const updated = updateFormingCandle(candles, symbol.id);
      this.cache.set(key, updated);
      const last = updated[updated.length - 1];
      onBar(candleToBar(last));
    }, 750);
    return () => clearInterval(interval);
  }

  async searchSymbols(_request: SymbolSearchRequest): Promise<SymbolMatch[]> {
    return [];
  }
}

export const feed = new BacktestDataFeed();
