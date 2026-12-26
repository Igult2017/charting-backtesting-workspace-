export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

function seededRandom(seed: number): number {
  let x = Math.sin(seed) * 10000;
  return x - Math.floor(x);
}

function roundPrice(value: number, digits: number): number {
  return Number(value.toFixed(digits));
}

function generateCandlesCore(
  symbol: import('./symbols').Symbol,
  tf: import('./timeframes').Timeframe,
  startSec: number,
  count: number,
): Candle[] {
  const seedBase = symbol.id.split('').reduce((a, c) => a + c.charCodeAt(0), 0) * 13 + tf.seconds;
  const alignedStart = Math.floor(startSec / tf.seconds) * tf.seconds;
  const candles: Candle[] = [];
  const tfMultiplier = Math.sqrt(tf.seconds / 900);
  const stepVol = symbol.vol * tfMultiplier;

  let price = symbol.base * (0.985 + seededRandom(seedBase) * 0.03);
  let momentum = 0.0;

  for (let i = 0; i < count; i++) {
    const time = alignedStart + i * tf.seconds;
    const r1 = seededRandom(seedBase + i * 7 + 1);
    const r2 = seededRandom(seedBase + i * 7 + 2);
    const r3 = seededRandom(seedBase + i * 7 + 3);
    const r4 = seededRandom(seedBase + i * 7 + 4);

    // Mean reversion pull toward base price
    const pull = (symbol.base - price) * 0.02;

    // Momentum persistence with decay
    momentum = momentum * 0.7 + (r1 - 0.495) * stepVol * 2.0;

    const delta = momentum + pull + (r1 - 0.495) * stepVol * 0.5;

    const open = price;
    const close = roundPrice(open + delta, symbol.digits);

    // Wick size proportional to volatility, larger on big moves
    const bodySize = Math.abs(close - open);
    const wickMult = 0.5 + Math.min(bodySize / stepVol, 2.0);
    const high = roundPrice(Math.max(open, close) + r2 * stepVol * wickMult, symbol.digits);
    const low = roundPrice(Math.min(open, close) - r3 * stepVol * wickMult, symbol.digits);

    // Volume correlates with move magnitude and adds randomness
    const volMult = 1.0 + Math.abs(delta) / stepVol;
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

export function generateCandles(symbol: import('./symbols').Symbol, tf: import('./timeframes').Timeframe, count = 220): Candle[] {
  const nowSec = Math.floor(Date.now() / 1000);
  return generateCandlesCore(symbol, tf, nowSec - count * tf.seconds, count);
}

export function generateCandlesFromStart(
  symbol: import('./symbols').Symbol,
  tf: import('./timeframes').Timeframe,
  startTimeMs: number,
  count = 220,
): Candle[] {
  const startSec = Math.floor(startTimeMs / 1000);
  return generateCandlesCore(symbol, tf, startSec, count);
}

export function updateFormingCandle(candles: Candle[], symbol: import('./symbols').Symbol): Candle[] {
  if (!candles.length) return candles;
  const copy = [...candles];
  const last = { ...copy[copy.length - 1] };
  const move = (Math.random() - 0.498) * symbol.vol * 0.28;
  const newClose = roundPrice(last.close + move, symbol.digits);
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
