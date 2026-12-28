import {
  findImbalances,
  findStackedImbalances,
  rowKey,
  rowPrice,
} from './vendorLib/footprint';
import { cumulativeDelta } from './vendorLib/cvd';
import { volumeProfile, type VolumeProfile } from './vendorLib/profile';
import { findAbsorption } from './vendorLib/absorption';
import type { FootprintCandle, Level } from './vendorLib/types';
import type { OrderFlowTick } from './ticks';
import type {
  ExhaustionEvent,
  HeatmapCell,
  ImbalanceEvent,
  LargeEvent,
  LiquidityLadder,
  LiquidityLevel,
  OrderFlowOptions,
  OrderFlowResult,
  StackedImbalanceEvent,
} from './types';

interface FootprintBucket {
  candle: FootprintCandle;
  rows: Map<number, Level>;
  running: number;
}

function emptyResult(ticks: OrderFlowTick[], warnings: string[]): OrderFlowResult {
  const emptyProfile: VolumeProfile = { levels: [], total: 0, poc: Number.NaN, vah: Number.NaN, val: Number.NaN };
  const emptyLadder: LiquidityLadder = { bestBid: 0, bestAsk: 0, mid: 0, spread: 0, rows: [], imbalance: 0 };
  return {
    candles: [],
    cvd: [],
    profile: emptyProfile,
    imbalances: [],
    stacks: [],
    absorption: [],
    exhaustion: [],
    depth: emptyLadder,
    heatmap: [],
    events: [],
    warnings,
    tickCount: ticks.length,
    candleCount: 0,
  };
}

export function buildFootprintFromTicks(
  ticks: OrderFlowTick[],
  opts: { timeframeMs: number; rowSize: number },
): FootprintCandle[] {
  if (!(opts.timeframeMs > 0)) throw new RangeError('timeframeMs must be > 0');
  if (!(opts.rowSize > 0)) throw new RangeError('rowSize must be > 0');

  const sorted = [...ticks].sort((a, b) => a.timeMs - b.timeMs);
  const buckets = new Map<number, FootprintBucket>();

  for (const tick of sorted) {
    const start = Math.floor(tick.timeMs / opts.timeframeMs) * opts.timeframeMs;
    let bucket = buckets.get(start);
    if (!bucket) {
      const mid = (tick.bid + tick.ask) / 2;
      bucket = {
        candle: {
          openTime: start,
          closeTime: start + opts.timeframeMs,
          open: mid,
          high: Math.max(tick.bid, tick.ask),
          low: Math.min(tick.bid, tick.ask),
          close: mid,
          levels: [],
          volume: 0,
          buyVolume: 0,
          sellVolume: 0,
          delta: 0,
          minDelta: 0,
          maxDelta: 0,
          trades: 0,
          poc: mid,
        },
        rows: new Map<number, Level>(),
        running: 0,
      };
      buckets.set(start, bucket);
    }

    const candle = bucket.candle;
    candle.high = Math.max(candle.high, tick.bid, tick.ask);
    candle.low = Math.min(candle.low, tick.bid, tick.ask);
    candle.close = (tick.bid + tick.ask) / 2;

    const addVolume = (price: number, volume: number, side: 'bid' | 'ask') => {
      if (volume <= 0) return;
      const key = rowKey(price, opts.rowSize);
      let row = bucket.rows.get(key);
      if (!row) {
        row = { price: rowPrice(key, opts.rowSize), bid: 0, ask: 0 };
        bucket.rows.set(key, row);
      }
      if (side === 'bid') row.bid += volume;
      else row.ask += volume;
    };

    let tickVolume: number;
    let buyVolume: number;
    let sellVolume: number;
    if (tick.kind === 'trade') {
      const volume = tick.side === 'BUY' ? tick.askVolume : tick.bidVolume;
      if (tick.side === 'BUY') addVolume(tick.ask, volume, 'ask');
      else addVolume(tick.bid, volume, 'bid');
      tickVolume = volume;
      buyVolume = tick.side === 'BUY' ? volume : 0;
      sellVolume = tick.side === 'SELL' ? volume : 0;
      candle.trades += 1;
    } else {
      addVolume(tick.bid, tick.bidVolume, 'bid');
      addVolume(tick.ask, tick.askVolume, 'ask');
      tickVolume = tick.bidVolume + tick.askVolume;
      buyVolume = tick.askVolume;
      sellVolume = tick.bidVolume;
    }

    candle.volume += tickVolume;
    candle.buyVolume += buyVolume;
    candle.sellVolume += sellVolume;
    bucket.running += buyVolume - sellVolume;
    candle.delta = bucket.running;
    if (bucket.running < candle.minDelta) candle.minDelta = bucket.running;
    if (bucket.running > candle.maxDelta) candle.maxDelta = bucket.running;
  }

  const out: FootprintCandle[] = [];
  for (const bucket of buckets.values()) {
    const candle = bucket.candle;
    candle.levels = [...bucket.rows.values()].sort((a, b) => a.price - b.price);
    let best = -1;
    for (const row of candle.levels) {
      const total = row.bid + row.ask;
      if (total > best) {
        best = total;
        candle.poc = row.price;
      }
    }
    if (candle.volume > 0) out.push(candle);
  }
  return out.sort((a, b) => a.openTime - b.openTime);
}

export function buildLiquidityLadder(
  ticks: OrderFlowTick[],
  opts: { rowSize: number; depth?: number; lookbackTicks?: number },
): LiquidityLadder {
  const rowSize = opts.rowSize;
  const depth = opts.depth ?? 15;
  const lookback = Math.max(1, opts.lookbackTicks ?? 1000);
  const recent = ticks.slice(-lookback);
  if (recent.length === 0) {
    return { bestBid: 0, bestAsk: 0, mid: 0, spread: 0, rows: [], imbalance: 0 };
  }
  const last = recent[recent.length - 1]!;
  const mid = (last.bid + last.ask) / 2;
  const center = rowKey(mid, rowSize);
  const rows = new Map<number, LiquidityLevel>();
  for (let key = center - depth; key <= center + depth; key++) {
    rows.set(key, { price: rowPrice(key, rowSize), bidVolume: 0, askVolume: 0, cumulativeBid: 0, cumulativeAsk: 0 });
  }
  for (const tick of recent) {
    const bidKey = rowKey(tick.bid, rowSize);
    const askKey = rowKey(tick.ask, rowSize);
    const bidRow = rows.get(bidKey);
    const askRow = rows.get(askKey);
    if (bidRow) bidRow.bidVolume += tick.bidVolume;
    if (askRow) askRow.askVolume += tick.askVolume;
  }

  const list = [...rows.values()].sort((a, b) => b.price - a.price);
  let cumulativeBid = 0;
  let cumulativeAsk = 0;
  let totalBid = 0;
  let totalAsk = 0;
  for (const row of list) {
    cumulativeBid += row.bidVolume;
    cumulativeAsk += row.askVolume;
    totalBid += row.bidVolume;
    totalAsk += row.askVolume;
    row.cumulativeBid = cumulativeBid;
    row.cumulativeAsk = cumulativeAsk;
  }
  return {
    bestBid: last.bid,
    bestAsk: last.ask,
    mid,
    spread: last.ask - last.bid,
    rows: list,
    imbalance: totalBid + totalAsk > 0 ? (totalBid - totalAsk) / (totalBid + totalAsk) : 0,
  };
}

export function buildHeatmap(
  ticks: OrderFlowTick[],
  opts: { rowSize: number; bucketMs: number },
): HeatmapCell[] {
  if (!(opts.bucketMs > 0)) throw new RangeError('bucketMs must be > 0');
  const cells = new Map<string, HeatmapCell>();
  for (const tick of ticks) {
    const bucketStart = Math.floor(tick.timeMs / opts.bucketMs) * opts.bucketMs;
    const price = (tick.bid + tick.ask) / 2;
    const key = `${bucketStart}|${rowKey(price, opts.rowSize)}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = {
        timeStart: bucketStart,
        timeEnd: bucketStart + opts.bucketMs,
        price: rowPrice(rowKey(price, opts.rowSize), opts.rowSize),
        bidVolume: 0,
        askVolume: 0,
      };
      cells.set(key, cell);
    }
    cell.bidVolume += tick.bidVolume;
    cell.askVolume += tick.askVolume;
  }
  return [...cells.values()].sort((a, b) => a.timeStart - b.timeStart || a.price - b.price);
}

export function findLargeEvents(
  ticks: OrderFlowTick[],
  opts: { bucketMs: number; volumeMultiplier?: number },
): LargeEvent[] {
  if (!(opts.bucketMs > 0)) throw new RangeError('bucketMs must be > 0');
  const multiplier = opts.volumeMultiplier ?? 3;
  const buckets = new Map<number, {
    start: number;
    end: number;
    bidVolume: number;
    askVolume: number;
    priceStart: number;
    priceEnd: number;
  }>();
  for (const tick of ticks) {
    const start = Math.floor(tick.timeMs / opts.bucketMs) * opts.bucketMs;
    let bucket = buckets.get(start);
    if (!bucket) {
      bucket = { start, end: start + opts.bucketMs, bidVolume: 0, askVolume: 0, priceStart: (tick.bid + tick.ask) / 2, priceEnd: (tick.bid + tick.ask) / 2 };
      buckets.set(start, bucket);
    }
    const mid = (tick.bid + tick.ask) / 2;
    bucket.bidVolume += tick.bidVolume;
    bucket.askVolume += tick.askVolume;
    bucket.priceEnd = mid;
  }
  const items = [...buckets.values()].sort((a, b) => a.start - b.start);
  if (items.length === 0) return [];
  const volumes = items.map(b => b.bidVolume + b.askVolume).sort((a, b) => a - b);
  const moves = items.map(b => Math.abs(b.priceEnd - b.priceStart)).sort((a, b) => a - b);
  const median = (values: number[]) => values.length % 2 === 0
    ? (values[values.length / 2 - 1]! + values[values.length / 2]!) / 2
    : values[(values.length - 1) / 2]!;
  const medianVolume = median(volumes) || 1;
  const medianMove = median(moves) || 1;

  return items
    .map(bucket => {
      const volume = bucket.bidVolume + bucket.askVolume;
      const move = Math.abs(bucket.priceEnd - bucket.priceStart);
      const volumeRatio = volume / medianVolume;
      const moveRatio = move / medianMove;
      const score = Math.max(volumeRatio, moveRatio);
      if (score < multiplier) return null;
      return {
        timeStart: bucket.start,
        timeEnd: bucket.end,
        priceStart: bucket.priceStart,
        priceEnd: bucket.priceEnd,
        bidVolume: bucket.bidVolume,
        askVolume: bucket.askVolume,
        volume,
        type: volumeRatio >= moveRatio ? 'liquidity-spike' as const : 'price-move' as const,
        score,
      };
    })
    .filter((event): event is LargeEvent => event !== null);
}

export function findExhaustion(
  candles: FootprintCandle[],
  opts: {
    rowSize: number;
    edgeRows?: number;
    volumeMultiple?: number;
    confirmBars?: number;
    minVolume?: number;
    toleranceRows?: number;
  },
): ExhaustionEvent[] {
  const edge = opts.edgeRows ?? 3;
  const multiple = opts.volumeMultiple ?? 2;
  const confirmBars = opts.confirmBars ?? 3;
  const minVolume = opts.minVolume ?? 0;
  const toleranceRows = opts.toleranceRows ?? 0;
  const out: ExhaustionEvent[] = [];

  candles.forEach((candle, index) => {
    const n = candle.levels.length;
    if (n < edge + 1) return;
    const restRows = n - edge;
    const total = (levels: Level[]) => levels.reduce((sum, row) => sum + row.bid + row.ask, 0);
    const ratio = (edgeVolume: number, rest: number) => (rest > 0 ? edgeVolume / edge / (rest / 2 / restRows) : Number.POSITIVE_INFINITY);
    const tol = toleranceRows * opts.rowSize;
    const later = candles.slice(index + 1, index + 1 + confirmBars);
    const complete = later.length === confirmBars;

    const lowSold = candle.levels.slice(0, edge).reduce((sum, row) => sum + row.bid, 0);
    const lowMultiple = ratio(lowSold, total(candle.levels.slice(edge)));
    if (lowSold > 0 && lowSold >= minVolume && lowMultiple >= multiple) {
      const reversed = later.every(bar => bar.close > candle.low + tol);
      if (reversed) out.push({ index, time: candle.openTime, price: candle.low, side: 'bid', volume: lowSold, multiple: lowMultiple, confirmed: complete });
    }

    const highBought = candle.levels.slice(n - edge).reduce((sum, row) => sum + row.ask, 0);
    const highMultiple = ratio(highBought, total(candle.levels.slice(0, n - edge)));
    if (highBought > 0 && highBought >= minVolume && highMultiple >= multiple) {
      const reversed = later.every(bar => bar.close < candle.high - tol);
      if (reversed) out.push({ index, time: candle.openTime, price: candle.high, side: 'ask', volume: highBought, multiple: highMultiple, confirmed: complete });
    }
  });
  return out;
}

export function computeOrderFlow(ticks: OrderFlowTick[], opts: OrderFlowOptions): OrderFlowResult {
  const sorted = [...ticks].sort((a, b) => a.timeMs - b.timeMs);
  if (sorted.length === 0) return emptyResult(sorted, ['No ticks loaded.']);

  const rowSize = opts.rowSize;
  if (!(rowSize > 0)) throw new RangeError('rowSize must be > 0');
  const candleMs = opts.candleMs ?? 60_000;
  const candles = buildFootprintFromTicks(sorted, { timeframeMs: candleMs, rowSize });
  if (candles.length === 0) return emptyResult(sorted, ['No valid ticks produced a footprint candle.']);

  const imbalances: ImbalanceEvent[] = [];
  const stacks: StackedImbalanceEvent[] = [];
  for (const candle of candles) {
    const candleImbalances = findImbalances(candle, {
      rowSize,
      ratio: opts.imbalanceRatio ?? 3,
      minVolume: opts.minVolume ?? 0,
    });
    for (const imbalance of candleImbalances) imbalances.push({ ...imbalance, candleTime: candle.openTime });
    const candleStacks = findStackedImbalances(candleImbalances, rowSize, opts.stackedMinCount ?? 3);
    for (const stack of candleStacks) stacks.push({ ...stack, candleTime: candle.openTime });
  }

  const cvd = cumulativeDelta(candles);
  const profile = volumeProfile(candles, rowSize, opts.valueArea ?? 0.7);
  const absorption = findAbsorption(candles, {
    rowSize,
    edgeRows: opts.absorptionEdgeRows ?? 3,
    volumeMultiple: opts.absorptionMultiple ?? 2,
    confirmBars: opts.confirmBars ?? 3,
    minVolume: opts.minVolume ?? 0,
  });
  const exhaustion = findExhaustion(candles, {
    rowSize,
    edgeRows: opts.exhaustionEdgeRows ?? 3,
    volumeMultiple: opts.exhaustionMultiple ?? 2,
    confirmBars: opts.confirmBars ?? 3,
    minVolume: opts.minVolume ?? 0,
    toleranceRows: opts.exhaustionToleranceRows ?? 0,
  });
  const depth = buildLiquidityLadder(sorted, {
    rowSize,
    depth: opts.depthRows ?? 15,
    lookbackTicks: opts.ladderLookbackTicks ?? 1000,
  });
  const heatmap = buildHeatmap(sorted, { rowSize, bucketMs: opts.heatmapBucketMs ?? candleMs });
  const events = findLargeEvents(sorted, {
    bucketMs: opts.eventBucketMs ?? candleMs,
    volumeMultiplier: opts.eventVolumeMultiplier ?? 3,
  });

  const warnings: string[] = [];
  if (sorted.every(tick => tick.kind === 'quote')) {
    warnings.push('Quote ticks: bid/ask volumes are available liquidity, not traded aggression. CVD is liquidity CVD. No trade prints, aggressor side, or L2 history.');
  }
  if (sorted.some(tick => tick.kind === 'trade')) {
    warnings.push('Includes trade ticks. True footprint/delta are available where side and volume fields are valid.');
  }
  if (sorted.some(tick => tick.source.includes('synthetic'))) {
    warnings.push('Synthetic tick data. Values are for UI/tests, not market observation.');
  }
  if (opts.maxTicks !== undefined && sorted.length > opts.maxTicks) {
    warnings.push(`${sorted.length} ticks loaded; maxTicks is ${opts.maxTicks}. Results include all ticks unless the caller slices first.`);
  }

  return {
    candles,
    cvd,
    profile,
    imbalances,
    stacks,
    absorption,
    exhaustion,
    depth,
    heatmap,
    events,
    warnings,
    tickCount: sorted.length,
    candleCount: candles.length,
  };
}
