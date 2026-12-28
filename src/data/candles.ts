export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** Seeded PRNG (mulberry32) - deterministic and fast. */
function mulberry32(seed: number): () => number {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundPrice(value: number, digits: number): number {
  return Number(value.toFixed(digits));
}

/** Session classification by UTC hour. */
export function sessionFromUtcHour(utcHour: number): 'Tokyo' | 'London' | 'NewYork' | 'Overlap' | 'Other' | 'Closed' {
  if (utcHour >= 22 || utcHour < 1) return 'Tokyo';
  if (utcHour >= 8 && utcHour < 16) return 'London';
  if (utcHour >= 13 && utcHour < 21) return 'NewYork';
  if (utcHour >= 8 && utcHour < 12) return 'Overlap'; // London/NY overlap 08:00-12:00 UTC
  if (utcHour >= 0 && utcHour < 8) return 'Other';
  return 'Closed';
}

/** Check if a timestamp falls on a weekend (Sat/Sun UTC). */
export function isWeekend(tsMs: number): boolean {
  const d = new Date(tsMs);
  return d.getUTCDay() === 6 || d.getUTCDay() === 0;
}

/** Default pip/spread by symbol. */
function pipSizeFor(symbol: string): number {
  switch (symbol) {
    case 'EURUSD': case 'GBPUSD': case 'AUDUSD': return 0.0001;
    case 'GBPJPY': return 0.01;
    case 'XAUUSD': return 0.1;
    case 'NAS100': return 1.0;
    case 'SPX500': return 0.5;
    case 'BTCUSD': return 1.0;
    default: return 0.0001;
  }
}

function basePriceFor(symbol: string): number {
  switch (symbol) {
    case 'EURUSD': return 1.08420;
    case 'GBPUSD': return 1.26840;
    case 'GBPJPY': return 194.280;
    case 'AUDUSD': return 0.65420;
    case 'XAUUSD': return 2642.50;
    case 'NAS100': return 21480.25;
    case 'SPX500': return 5984.50;
    case 'BTCUSD': return 96420.00;
    default: return 1.0;
  }
}

function volFor(symbol: string): number {
  switch (symbol) {
    case 'EURUSD': return 0.0008;
    case 'GBPUSD': return 0.0010;
    case 'GBPJPY': return 0.14;
    case 'AUDUSD': return 0.0007;
    case 'XAUUSD': return 2.8;
    case 'NAS100': return 24.5;
    case 'SPX500': return 5.2;
    case 'BTCUSD': return 240.0;
    default: return 0.0008;
  }
}

/** Generate deterministic synthetic candles with volatility clustering, sessions, bid/ask/spread. */
export function generateCandlesCore(
  symbolId: string,
  tfSeconds: number,
  startSec: number,
  count: number,
): Candle[] {
  const symbol = symbolId;
  const base = basePriceFor(symbol);
  const vol = volFor(symbol);
  const seedBase = symbol.split('').reduce((a, c) => a + c.charCodeAt(0), 0) * 13 + tfSeconds;
  const rng = mulberry32(seedBase);
  const alignedStart = Math.floor(startSec / tfSeconds) * tfSeconds;
  const tfMultiplier = Math.sqrt(tfSeconds / 900);
  const stepVol = vol * tfMultiplier;

  const candles: Candle[] = [];
  let price = base * (0.985 + rng() * 0.03);
  // GARCH-like volatility state
  let volState = stepVol;
  let momentum = 0.0;

  for (let i = 0; i < count; i++) {
    const time = alignedStart + i * tfSeconds;
    const utcHour = new Date(time * 1000).getUTCHours();
    const session = sessionFromUtcHour(utcHour);
    const isWeekendFlag = isWeekend(time * 1000);

    // Session volatility multiplier
    let sessionMult = 1.0;
    if (session === 'London') sessionMult = 1.3;
    if (session === 'NewYork') sessionMult = 1.4;
    if (session === 'Overlap') sessionMult = 1.6;
    if (session === 'Tokyo') sessionMult = 0.7;
    if (session === 'Closed' || isWeekendFlag) sessionMult = 0.1;

    // GARCH(1,1)-like volatility clustering
    const r1 = rng();
    const r2 = rng();
    const r3 = rng();
    const r4 = rng();

    const omega = 0.000001 * stepVol * stepVol;
    const alpha = 0.1;
    const beta = 0.85;
    volState = Math.sqrt(Math.max(omega + alpha * (momentum * momentum) + beta * volState * volState, stepVol * 0.1));
    const step = volState * sessionMult;

    // Momentum with decay
    momentum = momentum * 0.7 + (r1 - 0.495) * step * 2.0;

    // Mean reversion pull toward base
    const pull = (base - price) * 0.02;

    const delta = momentum + pull + (r1 - 0.495) * step * 0.5;

    const open = price;
    const close = roundPrice(open + delta, 5);

    // Wick size proportional to volatility
    const bodySize = Math.abs(close - open);
    const wickMult = 0.5 + Math.min(bodySize / step, 2.0);
    const high = roundPrice(Math.max(open, close) + r2 * step * wickMult, 5);
    const low = roundPrice(Math.min(open, close) - r3 * step * wickMult, 5);

    // Volume with session seasonality and move correlation
    const volMult = 1.0 + Math.abs(delta) / step + sessionMult * 0.5;
    const volume = Math.round(300 + r4 * 2500 * volMult);

    candles.push({
      time,
      open,
      high,
      low,
      close,
      volume,
    });

    price = close;
  }

  return candles;
}

export function generateCandles(symbolId: string, tfSeconds: number, count = 220): Candle[] {
  const nowSec = Math.floor(Date.now() / 1000);
  return generateCandlesCore(symbolId, tfSeconds, nowSec - count * tfSeconds, count);
}

export function generateCandlesFromStart(
  symbolId: string,
  tfSeconds: number,
  startTimeMs: number,
  count = 220,
): Candle[] {
  const startSec = Math.floor(startTimeMs / 1000);
  return generateCandlesCore(symbolId, tfSeconds, startSec, count);
}

export function updateFormingCandle(candles: Candle[], symbolId: string): Candle[] {
  if (!candles.length) return candles;
  const copy = [...candles];
  const last = { ...copy[copy.length - 1] };
  const pip = pipSizeFor(symbolId);
  const move = (Math.random() - 0.498) * pip * 28;
  const newClose = roundPrice(last.close + move, 5);
  last.close = newClose;
  if (newClose > last.high) last.high = newClose;
  if (newClose < last.low) last.low = newClose;
  last.volume += Math.floor(Math.random() * 14);
  copy[copy.length - 1] = last;
  return copy;
}

export function formatUTC(unixSec: number, includeDate = true): string {
  const d = new Date(unixSec * 1000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  if (!includeDate) return `${hh}:${mm}:${ss}`;
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${dd} ${mon} ${hh}:${mm}`;
}
