import { describe, expect, it } from 'vitest';
import { computeOrderFlow } from './calculations';
import { cumulative, deltas, imbalances, volumes } from './orderFlowSeries';
import { parseTicksCsv, parseTicksJson, syntheticTicks, ticksToBars } from './ticks';
import type { OrderFlowTick } from './types';
import type { Bar } from 'openalgo-charts';
import { findSymbolOrDefault } from '../../data/symbols';
import { TickStore, tickStore } from './tickStore';
import { attachOrderFlowTicks as attachOrderFlowTicksFromChart } from './chartIndicators';

describe('tick parsing', () => {
  it('parses quote CSV rows and sorts by time', () => {
    const result = parseTicksCsv([
      'time,bid,ask,bid_volume,ask_volume',
      '1700000002000,1.00020,1.00030,20,10',
      '1700000001000,1.00000,1.00010,5,3',
    ].join('\n'));

    expect(result.errors).toEqual([]);
    expect(result.ticks).toHaveLength(2);
    expect(result.ticks[0].timeMs).toBe(1700000001000);
    expect(result.ticks[0].kind).toBe('quote');
    expect(result.ticks[1].bidVolume).toBe(20);
    expect(result.ticks[1].askVolume).toBe(10);
  });

  it('normalises a trade tick into bid or ask volume using its aggressor side', () => {
    const sell = parseTicksCsv([
      'time,bid,ask,bid_volume,ask_volume,side',
      '1000,1.00000,1.00010,10,0,SELL',
    ].join('\n'));
    expect(sell.errors).toEqual([]);
    expect(sell.ticks[0]).toMatchObject({ kind: 'trade', side: 'SELL', bidVolume: 10, askVolume: 0 });

    const buy = parseTicksCsv([
      'time,bid,ask,bid_volume,ask_volume,side',
      '1000,1.00000,1.00010,0,10,BUY',
    ].join('\n'));
    expect(buy.ticks[0]).toMatchObject({ kind: 'trade', side: 'BUY', bidVolume: 0, askVolume: 10 });
  });

  it('skips zero-volume rows and rejects negative volumes', () => {
    const zero = parseTicksCsv([
      'time,bid,ask,bid_volume,ask_volume',
      '1000,1.00000,1.00010,0,0',
    ].join('\n'));
    expect(zero.ticks).toHaveLength(0);
    expect(zero.warnings.join(' ')).toMatch(/zero volume/i);

    const negative = parseTicksCsv([
      'time,bid,ask,bid_volume,ask_volume',
      '1000,1.00000,1.00010,-1,5',
    ].join('\n'));
    expect(negative.ticks).toHaveLength(0);
    expect(negative.errors.join(' ')).toMatch(/negative volume/i);
  });

  it('parses JSON objects with isBuyerMaker and defaults a missing side from volumes', () => {
    const result = parseTicksJson({
      ticks: [
        { time: 1000, bid: 1, ask: 1.1, bid_volume: 4, ask_volume: 6, isBuyerMaker: false },
        { time: 2000, bid: 1, ask: 1.1, bid_volume: 8, ask_volume: 0 },
      ],
    });

    expect(result.errors).toEqual([]);
    expect(result.ticks[0]).toMatchObject({ kind: 'trade', side: 'BUY', bidVolume: 0, askVolume: 6 });
    expect(result.ticks[1]).toMatchObject({ kind: 'trade', side: 'SELL', bidVolume: 8, askVolume: 0 });
  });

  it('keeps synthetic quote ticks near the symbol base', () => {
    const ticks = syntheticTicks(findSymbolOrDefault('EURUSD'), { count: 1200, seed: 12345 });
    const prices = ticks.map(tick => (tick.bid + tick.ask) / 2);
    expect(ticks).toHaveLength(1200);
    expect(ticks.every(tick => tick.kind === 'quote')).toBe(true);
    expect(Math.max(...prices) - Math.min(...prices)).toBeLessThan(0.1);
    expect(prices[0]).toBeGreaterThan(1.0);
    expect(prices[0]).toBeLessThan(1.2);
  });

  it('converts ticks to time bars using mid price and total liquidity', () => {
    const bars = ticksToBars([
      { timeMs: 0, bid: 1.0, ask: 1.2, bidVolume: 2, askVolume: 3, kind: 'quote', source: 'test' },
      { timeMs: 30_000, bid: 1.4, ask: 1.6, bidVolume: 4, askVolume: 5, kind: 'quote', source: 'test' },
    ], 60_000);

    expect(bars).toHaveLength(1);
    expect(bars[0].timeMs).toBe(0);
    expect(bars[0].open).toBe(1.1);
    expect(bars[0].high).toBe(1.5);
    expect(bars[0].low).toBe(1.1);
    expect(bars[0].close).toBe(1.5);
    expect(bars[0].volume).toBe(14);
  });
});

describe('chart indicator series', () => {
  const bars: Bar[] = [
    { time: 0, open: 100, high: 101, low: 99, close: 100, volume: 10 },
    { time: 1, open: 100, high: 102, low: 99, close: 101, volume: 10 },
    { time: 2, open: 101, high: 103, low: 100, close: 102, volume: 10 },
  ];
  const ticks: OrderFlowTick[] = [
    { timeMs: 0, bid: 100, ask: 101, bidVolume: 2, askVolume: 4, kind: 'quote', source: 'test' },
    { timeMs: 1000, bid: 101, ask: 102, bidVolume: 6, askVolume: 2, kind: 'quote', source: 'test' },
    { timeMs: 2000, bid: 102, ask: 103, bidVolume: 1, askVolume: 5, kind: 'quote', source: 'test' },
  ];

  it('computes CVD, delta and imbalance from tick volumes', () => {
    const values = volumes(bars, ticks);
    expect(cumulative(values)).toEqual([2, -2, 2]);
    expect(deltas(values)).toEqual([2, -4, 4]);
    expect(imbalances(values)).toEqual([1 / 3, -1 / 2, 2 / 3]);
  });

  it('falls back to candle direction when no ticks are loaded', () => {
    const values = volumes(bars, []);
    expect(cumulative(values)).toEqual([10, 20, 30]);
    expect(deltas(values)).toEqual([10, 10, 10]);
  });
});

describe('order-flow calculations', () => {
  it('builds a candle, liquidity ladder, CVD, heatmap and warnings for quote ticks', () => {
    const ticks: OrderFlowTick[] = [
      { timeMs: 0, bid: 100, ask: 101, bidVolume: 10, askVolume: 20, kind: 'quote', source: 'test' },
      { timeMs: 30_000, bid: 102, ask: 103, bidVolume: 20, askVolume: 10, kind: 'quote', source: 'test' },
    ];
    const result = computeOrderFlow(ticks, { rowSize: 2, candleMs: 60_000 });

    expect(result.tickCount).toBe(2);
    expect(result.candleCount).toBe(1);
    expect(result.candles[0].levels).toHaveLength(2);
    expect(result.profile.levels).toHaveLength(2);
    expect(result.cvd).toHaveLength(1);
    expect(result.depth.rows.length).toBeGreaterThan(0);
    expect(result.heatmap.length).toBeGreaterThan(0);
    expect(result.warnings.join(' ')).toMatch(/liquidity, not traded aggression/i);
  });

  it('keeps trade delta directional while quote ticks produce liquidity CVD', () => {
    const ticks: OrderFlowTick[] = [
      { timeMs: 0, bid: 100, ask: 101, bidVolume: 0, askVolume: 10, kind: 'trade', side: 'BUY', source: 'test' },
      { timeMs: 30_000, bid: 102, ask: 103, bidVolume: 20, askVolume: 0, kind: 'trade', side: 'SELL', source: 'test' },
    ];
    const result = computeOrderFlow(ticks, { rowSize: 2, candleMs: 60_000 });

    expect(result.candles[0].buyVolume).toBe(10);
    expect(result.candles[0].sellVolume).toBe(20);
    expect(result.candles[0].delta).toBe(-10);
    expect(result.cvd[0].cvd).toBe(-10);
  expect(result.warnings.join(' ')).toMatch(/trade ticks/i);
});

describe('tick store', () => {
  it('stores and retrieves ticks per symbol', () => {
    const store = new TickStore();
    const ticks: OrderFlowTick[] = [
      { timeMs: 1000, bid: 1.0, ask: 1.1, bidVolume: 10, askVolume: 20, kind: 'quote', source: 'test' },
      { timeMs: 2000, bid: 1.1, ask: 1.2, bidVolume: 30, askVolume: 40, kind: 'trade', side: 'BUY', source: 'test' },
    ];

    store.setTicks('EURUSD', ticks);
    const retrieved = store.getTicks('EURUSD');
    expect(retrieved).toHaveLength(2);
    expect(retrieved[0].timeMs).toBe(1000);
    expect(retrieved[1].timeMs).toBe(2000);
  });

  it('returns empty array for unknown symbol', () => {
    const store = new TickStore();
    const ticks = store.getTicks('UNKNOWN');
    expect(ticks).toEqual([]);
  });

  it('notifies listeners on tick update', () => {
    const store = new TickStore();
    let callCount = 0;
    const unsub = store.subscribe(() => callCount++);

    store.setTicks('EURUSD', [{ timeMs: 1, bid: 1, ask: 1.1, bidVolume: 1, askVolume: 1, kind: 'quote', source: 'test' }]);
    expect(callCount).toBe(1);

    unsub();
    store.setTicks('EURUSD', [{ timeMs: 2, bid: 1, ask: 1.1, bidVolume: 1, askVolume: 1, kind: 'quote', source: 'test' }]);
    expect(callCount).toBe(1);
  });

  it('clears ticks for specific symbol', () => {
    const store = new TickStore();
    store.setTicks('EURUSD', [{ timeMs: 1, bid: 1, ask: 1.1, bidVolume: 1, askVolume: 1, kind: 'quote', source: 'test' }]);
    store.setTicks('GBPUSD', [{ timeMs: 1, bid: 1.5, ask: 1.6, bidVolume: 2, askVolume: 2, kind: 'quote', source: 'test' }]);

    store.clear('EURUSD');
    expect(store.getTicks('EURUSD')).toHaveLength(0);
    expect(store.getTicks('GBPUSD')).toHaveLength(1);
  });
});

describe('chart indicator attachment', () => {
  it('attachOrderFlowTicks subscribes and triggers recalculation', () => {
    const store: Record<string, unknown> = {};
    // Set ticks on the default tickStore instance (same one used by attachOrderFlowTicks)
    tickStore.setTicks('EURUSD', [
      { timeMs: 1, bid: 1.0, ask: 1.1, bidVolume: 10, askVolume: 20, kind: 'quote', source: 'test' },
    ]);

    let callCount = 0;
    const unsub = attachOrderFlowTicksFromChart(store, () => 'EURUSD', () => {
      callCount++;
    });

    expect(callCount).toBe(1); // initial sync call
    unsub();

    // Subsequent changes should not trigger
    tickStore.setTicks('EURUSD', [
      { timeMs: 2, bid: 1.0, ask: 1.1, bidVolume: 10, askVolume: 20, kind: 'quote', source: 'test' },
    ]);
    expect(callCount).toBe(1);
  });
});
});