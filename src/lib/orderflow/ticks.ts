import type { Symbol } from '../../data/symbols';

export type TickKind = 'quote' | 'trade';

export interface OrderFlowTick {
  timeMs: number;
  bid: number;
  ask: number;
  bidVolume: number;
  askVolume: number;
  kind: TickKind;
  side?: 'BUY' | 'SELL';
  source: string;
  symbol?: string;
}

export interface TickParseResult {
  ticks: OrderFlowTick[];
  errors: string[];
  warnings: string[];
}

interface RawTick {
  timeMs: number;
  bid: number;
  ask: number;
  bidVolume: number;
  askVolume: number;
  kind: 'quote' | 'trade';
  side?: 'BUY' | 'SELL';
  source: string;
  symbol?: string;
}

function mulberry32(seed: number): () => number {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          value += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        value += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(value);
      value = '';
    } else if (ch === '\n') {
      row.push(value);
      rows.push(row);
      row = [];
      value = '';
    } else if (ch !== '\r') {
      value += ch;
    }
  }
  if (value.length > 0 || row.length > 0) {
    row.push(value);
    rows.push(row);
  }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}

function numberOrNull(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseTime(value: string, warnings: string[]): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric)) {
    // Accept seconds or milliseconds; values below 1e11 are treated as seconds.
    return numeric < 1e11 ? numeric * 1000 : numeric;
  }
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) return parsed;
  warnings.push(`Unparseable timestamp: ${trimmed}`);
  return null;
}

function normalizeRaw(raw: RawTick, line: number, errors: string[], warnings: string[]): OrderFlowTick | null {
  if (!Number.isFinite(raw.timeMs) || raw.timeMs <= 0) {
    errors.push(`Line ${line}: invalid timestamp`);
    return null;
  }
  if (!Number.isFinite(raw.bid) || !Number.isFinite(raw.ask)) {
    errors.push(`Line ${line}: invalid bid/ask`);
    return null;
  }
  if (raw.bid > raw.ask) {
    warnings.push(`Line ${line}: bid > ask; swapped prices`);
    [raw.bid, raw.ask] = [raw.ask, raw.bid];
  }
  if (raw.bidVolume < 0 || raw.askVolume < 0) {
    errors.push(`Line ${line}: negative volume`);
    return null;
  }
  if (raw.bidVolume + raw.askVolume === 0) {
    warnings.push(`Line ${line}: zero volume; skipped`);
    return null;
  }

  let kind: TickKind = raw.kind;
  let side = raw.side;
  if (kind === 'trade' && !side) {
    side = raw.askVolume > 0 && raw.bidVolume === 0 ? 'BUY' : raw.bidVolume > 0 && raw.askVolume === 0 ? 'SELL' : undefined;
  }
  if (kind === 'trade' && !side) {
    errors.push(`Line ${line}: trade tick without side/aggressor`);
    return null;
  }
  if (kind === 'trade') {
    const volume = side === 'BUY' ? raw.askVolume : raw.bidVolume;
    return {
      timeMs: raw.timeMs,
      bid: raw.bid,
      ask: raw.ask,
      bidVolume: side === 'SELL' ? volume : 0,
      askVolume: side === 'BUY' ? volume : 0,
      kind: 'trade',
      side,
      source: raw.source,
      symbol: raw.symbol,
    };
  }

  return {
    timeMs: raw.timeMs,
    bid: raw.bid,
    ask: raw.ask,
    bidVolume: raw.bidVolume,
    askVolume: raw.askVolume,
    kind: 'quote',
    source: raw.source,
    symbol: raw.symbol,
  };
}

function parseRows(rows: string[][], defaultSymbol: string, source: string): TickParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (rows.length === 0) return { ticks: [], errors: ['Empty CSV/JSON data'], warnings };
  const header = rows[0]!.map(h => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  const find = (...names: string[]) => header.findIndex(h => names.includes(h));
  const timeIdx = find('time', 'time_ms', 'timestamp', 'ts', 'date_time');
  const bidIdx = find('bid', 'bid_price');
  const askIdx = find('ask', 'ask_price');
  const bidVolIdx = find('bid_volume', 'bidvol', 'bid_size', 'bids_volume');
  const askVolIdx = find('ask_volume', 'askvol', 'ask_size', 'asks_volume');
  const sideIdx = find('side', 'aggressor', 'is_buyermaker', 'is_buyer_maker');
  const symbolIdx = find('symbol');
  const sourceIdx = find('source', 'feed');

  if (timeIdx < 0 || bidIdx < 0 || askIdx < 0) {
    return { ticks: [], errors: ['CSV/JSON must include time, bid, and ask columns'], warnings };
  }
  if (bidVolIdx < 0 && askVolIdx < 0) {
    return { ticks: [], errors: ['CSV/JSON must include bid_volume and ask_volume columns'], warnings };
  }

  const ticks: OrderFlowTick[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r]!;
    const get = (idx: number) => (idx >= 0 ? (cells[idx] ?? '') : '');
    const time = parseTime(get(timeIdx), warnings);
    const bid = numberOrNull(get(bidIdx));
    const ask = numberOrNull(get(askIdx));
    if (time === null || bid === null || ask === null) {
      errors.push(`Line ${r + 1}: missing/invalid time, bid, or ask`);
      continue;
    }
    const bidVolume = numberOrNull(get(bidVolIdx)) ?? 0;
    const askVolume = numberOrNull(get(askVolIdx)) ?? 0;
    const sideRaw = get(sideIdx).trim().toLowerCase();
    let kind: 'quote' | 'trade' = 'quote';
    let side: 'BUY' | 'SELL' | undefined;
    if (sideRaw) {
      kind = 'trade';
      side = sideRaw === 'buy' || sideRaw === '1' || sideRaw === 'true' || sideRaw === 'buymaker' ? 'BUY' : sideRaw === 'sell' || sideRaw === '-1' || sideRaw === 'false' || sideRaw === 'bidseller' ? 'SELL' : undefined;
      if (!side) {
        errors.push(`Line ${r + 1}: invalid side "${sideRaw}"`);
        continue;
      }
    } else if (bidVolume > 0 && askVolume === 0) {
      kind = 'trade';
      side = 'SELL';
    } else if (askVolume > 0 && bidVolume === 0) {
      kind = 'trade';
      side = 'BUY';
    }

    const raw: RawTick = {
      timeMs: time,
      bid,
      ask,
      bidVolume,
      askVolume,
      kind,
      side,
      source: get(sourceIdx).trim() || source,
      symbol: get(symbolIdx).trim() || defaultSymbol,
    };
    const tick = normalizeRaw(raw, r + 1, errors, warnings);
    if (tick) ticks.push(tick);
  }

  ticks.sort((a, b) => a.timeMs - b.timeMs || a.bid - b.bid || a.ask - b.ask);
  return { ticks, errors, warnings };
}

export function parseTicksCsv(text: string, defaultSymbol = 'EURUSD'): TickParseResult {
  return parseRows(parseCsv(text), defaultSymbol, 'csv');
}

export function parseTicksJson(value: unknown, defaultSymbol = 'EURUSD'): TickParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const rawArray = Array.isArray(value) ? value : Array.isArray((value as { ticks?: unknown })?.ticks) ? (value as { ticks: unknown[] }).ticks : null;
  if (!rawArray) return { ticks: [], errors: ['JSON must be an array or an object with a ticks array'], warnings };

  const ticks: OrderFlowTick[] = [];
  rawArray.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object') {
      errors.push(`Item ${index}: not an object`);
      return;
    }
    const r = raw as Record<string, unknown>;
    const timeMs = typeof r.time_ms === 'number' ? r.time_ms : typeof r.time === 'number' ? r.time : typeof r.timestamp === 'number' ? r.timestamp : null;
    const bid = typeof r.bid === 'number' ? r.bid : null;
    const ask = typeof r.ask === 'number' ? r.ask : null;
    const bidVolume = typeof r.bid_volume === 'number' ? r.bid_volume : typeof r.bidVolume === 'number' ? r.bidVolume : 0;
    const askVolume = typeof r.ask_volume === 'number' ? r.ask_volume : typeof r.askVolume === 'number' ? r.askVolume : 0;
    if (timeMs === null || bid === null || ask === null) {
      errors.push(`Item ${index}: missing time/bid/ask`);
      return;
    }
    const sideRaw = typeof r.side === 'string' ? r.side : typeof r.aggressor === 'string' ? r.aggressor : typeof r.isBuyerMaker === 'boolean' ? (r.isBuyerMaker ? 'SELL' : 'BUY') : '';
    let kind: 'quote' | 'trade' = 'quote';
    let side: 'BUY' | 'SELL' | undefined;
    if (sideRaw) {
      kind = 'trade';
      const s = sideRaw.toLowerCase();
      side = s === 'buy' || s === '1' || s === 'true' || s === 'buymaker' ? 'BUY' : s === 'sell' || s === '-1' || s === 'false' || s === 'bidseller' ? 'SELL' : undefined;
      if (!side) {
        errors.push(`Item ${index}: invalid side`);
        return;
      }
    } else if (bidVolume > 0 && askVolume === 0) {
      kind = 'trade';
      side = 'SELL';
    } else if (askVolume > 0 && bidVolume === 0) {
      kind = 'trade';
      side = 'BUY';
    }
    const tick = normalizeRaw({
      timeMs,
      bid,
      ask,
      bidVolume,
      askVolume,
      kind,
      side,
      source: typeof r.source === 'string' ? r.source : 'json',
      symbol: typeof r.symbol === 'string' ? r.symbol : defaultSymbol,
    }, index + 1, errors, warnings);
    if (tick) ticks.push(tick);
  });
  ticks.sort((a, b) => a.timeMs - b.timeMs);
  return { ticks, errors, warnings };
}

export function syntheticTicks(
  symbol: Symbol,
  options: { count?: number; startMs?: number; seed?: number; tickMs?: number } = {},
): OrderFlowTick[] {
  const count = Math.max(2, options.count ?? 3000);
  const endMs = options.startMs ?? Date.now();
  const startMs = endMs - 3600_000;
  const step = options.tickMs ?? Math.max(250, Math.round((endMs - startMs) / (count - 1)));
  const rng = mulberry32(options.seed ?? 0x9e3779b9);
  const base = symbol.base;
  const vol = symbol.vol;
  const spread = symbol.spread;
  const digits = symbol.digits;
  const round = (v: number) => Number(v.toFixed(digits));

  const ticks: OrderFlowTick[] = [];
  let price = base * (0.998 + rng() * 0.004);
  let volState = Math.max(vol, 1e-12);
  let momentum = 0;

  for (let i = 0; i < count; i++) {
    const timeMs = startMs + i * step;
    const r1 = rng();
    const r2 = rng();
    const r3 = rng();
    volState = Math.sqrt(Math.max(1e-12 + 0.05 * momentum * momentum + 0.9 * volState * volState, (vol * 0.1) ** 2));
    momentum = momentum * 0.85 + (r1 - 0.495) * volState * 2.2;
    price += momentum + (r2 - 0.495) * volState * 0.7;
    const mid = round(price);
    const halfSpread = round(spread / 2);
    const bid = Math.max(0, round(mid - halfSpread));
    const ask = round(mid + halfSpread);
    if (!(ask > bid)) {
      // Keep the book valid even with a tiny spread.
      const fallbackBid = round(mid);
      const fallbackAsk = round(mid + Math.max(spread, 1e-12));
      ticks.push({
        timeMs,
        bid: fallbackBid,
        ask: fallbackAsk,
        bidVolume: 1,
        askVolume: 1,
        kind: 'quote',
        source: 'synthetic',
        symbol: symbol.id,
      });
      continue;
    }

    const spike = r3 > 0.985 ? 40 + rng() * 400 : 0;
    const bidVolume = Math.max(1, Math.round((1 + rng() * 35 + spike) * (0.5 + r1)));
    const askVolume = Math.max(1, Math.round((1 + rng() * 35 + spike) * (0.5 + r2)));
    ticks.push({
      timeMs,
      bid,
      ask,
      bidVolume,
      askVolume,
      kind: 'quote',
      source: 'synthetic',
      symbol: symbol.id,
    });
  }
  return ticks;
}

export interface TickBar {
  timeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export function ticksToBars(ticks: OrderFlowTick[], timeframeMs: number): TickBar[] {
  if (!(timeframeMs > 0)) throw new RangeError('timeframeMs must be > 0');
  const sorted = [...ticks].sort((a, b) => a.timeMs - b.timeMs);
  const buckets = new Map<number, TickBar>();
  for (const tick of sorted) {
    const start = Math.floor(tick.timeMs / timeframeMs) * timeframeMs;
    let bar = buckets.get(start);
    if (!bar) {
      const mid = (tick.bid + tick.ask) / 2;
      bar = { timeMs: start, open: mid, high: mid, low: mid, close: mid, volume: 0 };
      buckets.set(start, bar);
    }
    const mid = (tick.bid + tick.ask) / 2;
    bar.high = Math.max(bar.high, mid);
    bar.low = Math.min(bar.low, mid);
    bar.close = mid;
    bar.volume += tick.bidVolume + tick.askVolume;
  }
  return [...buckets.values()].sort((a, b) => a.timeMs - b.timeMs);
}
