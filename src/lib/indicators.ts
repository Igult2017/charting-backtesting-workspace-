import type { Candle } from '../data/candles';

export interface IndicatorValues {
  ema20: (number | null)[];
  ema50: (number | null)[];
  bbUpper: (number | null)[];
  bbMiddle: (number | null)[];
  bbLower: (number | null)[];
  vwap: number[];
  rsi14: (number | null)[];
}

export function calcEMA(candles: Candle[], period: number): (number | null)[] {
  const k = 2 / (period + 1);
  const res: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length < period) return res;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += candles[i].close;
  res[period - 1] = sum / period;
  for (let i = period; i < candles.length; i++) {
    res[i] = candles[i].close * k + (res[i - 1] as number) * (1 - k);
  }
  return res;
}

export function calcBollinger(candles: Candle[], period = 20, mult = 2): { upper: (number | null)[]; middle: (number | null)[]; lower: (number | null)[] } {
  const upper: (number | null)[] = new Array(candles.length).fill(null);
  const middle: (number | null)[] = new Array(candles.length).fill(null);
  const lower: (number | null)[] = new Array(candles.length).fill(null);
  for (let i = period - 1; i < candles.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += candles[j].close;
    const mean = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) sq += (candles[j].close - mean) ** 2;
    const std = Math.sqrt(sq / period);
    middle[i] = mean;
    upper[i] = mean + mult * std;
    lower[i] = mean - mult * std;
  }
  return { upper, middle, lower };
}

export function calcVWAP(candles: Candle[]): number[] {
  const res: number[] = [];
  let cumPV = 0;
  let cumV = 0;
  for (let i = 0; i < candles.length; i++) {
    const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
    cumPV += tp * candles[i].volume;
    cumV += candles[i].volume;
    res.push(cumV > 0 ? cumPV / cumV : tp);
  }
  return res;
}

export function calcRSI(candles: Candle[], period = 14): (number | null)[] {
  const res: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length <= period) return res;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  res[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    res[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return res;
}

export function computeIndicators(candles: Candle[]): IndicatorValues {
  const bb = calcBollinger(candles, 20, 2);
  return {
    ema20: calcEMA(candles, 20),
    ema50: calcEMA(candles, 50),
    bbUpper: bb.upper,
    bbMiddle: bb.middle,
    bbLower: bb.lower,
    vwap: calcVWAP(candles),
    rsi14: calcRSI(candles, 14),
  };
}
