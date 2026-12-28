import { registerIndicator } from 'openalgo-charts';
import type { Bar, IndicatorDescriptor, IndicatorValues } from 'openalgo-charts';
import type { OrderFlowTick } from './types';
import { cumulative, deltas, imbalances, volumes } from './orderFlowSeries';
import { getOrderFlowTicks, subscribeOrderFlowTicks } from './tickStore';

interface Volumes {
  buy: number;
  sell: number;
}

function tickTicks(store: Record<string, unknown>): readonly OrderFlowTick[] {
  return Array.isArray(store.ticks) ? (store.ticks as OrderFlowTick[]) : [];
}

function series(store: Record<string, unknown>, bars: readonly Bar[]): Volumes[] {
  return volumes(bars, tickTicks(store));
}

function orderFlowCvd(bars: readonly Bar[], store: Record<string, unknown>): number[] {
  return cumulative(series(store, bars));
}

function orderFlowDelta(bars: readonly Bar[], store: Record<string, unknown>): number[] {
  return deltas(series(store, bars));
}

function orderFlowImbalance(bars: readonly Bar[], store: Record<string, unknown>): number[] {
  return imbalances(series(store, bars));
}

interface FootprintState {
  bars: readonly Bar[];
  ticks: readonly OrderFlowTick[];
  rowSize: number;
}

let footprintState: FootprintState | null = null;

function priceDecimals(rowSize: number): number {
  return Math.max(0, Math.ceil(-Math.log10(rowSize)));
}

interface DepthState {
  bars: readonly Bar[];
  ticks: readonly OrderFlowTick[];
  rowSize: number;
}

let depthState: DepthState | null = null;

function depthRows(state: DepthState): { text: string }[][] {
  if (state.ticks.length === 0) {
    const bar = state.bars[state.bars.length - 1];
    if (!bar) return [];
    return [
      [{ text: 'Price' }, { text: 'Open' }, { text: 'High' }, { text: 'Low' }, { text: 'Close' }, { text: 'Volume' }],
      [{ text: String(bar.time) }, { text: String(bar.open) }, { text: String(bar.high) }, { text: String(bar.low) }, { text: String(bar.close) }, { text: String(bar.volume ?? 0) }],
    ];
  }

  const lastTick = state.ticks[state.ticks.length - 1];
  const center = (lastTick.bid + lastTick.ask) / 2;
  const minKey = Math.floor((center - 12 * state.rowSize) / state.rowSize);
  const maxKey = Math.ceil((center + 12 * state.rowSize) / state.rowSize);
  const rows = new Map<number, { bid: number; ask: number }>();
  for (const tick of state.ticks) {
    const bidKey = Math.round(tick.bid / state.rowSize);
    const askKey = Math.round(tick.ask / state.rowSize);
    if (bidKey >= minKey && bidKey <= maxKey) {
      const row = rows.get(bidKey) ?? { bid: 0, ask: 0 };
      row.bid += tick.bidVolume;
      rows.set(bidKey, row);
    }
    if (askKey >= minKey && askKey <= maxKey) {
      const row = rows.get(askKey) ?? { bid: 0, ask: 0 };
      row.ask += tick.askVolume;
      rows.set(askKey, row);
    }
  }

  const decimals = priceDecimals(state.rowSize);
  let cumulativeBid = 0;
  let cumulativeAsk = 0;
  return [
    [{ text: 'Price' }, { text: 'Bid' }, { text: 'Ask' }, { text: 'Cum Bid' }, { text: 'Cum Ask' }],
    ...[...rows.keys()].sort((a, b) => a - b).map(key => {
      const row = rows.get(key)!;
      cumulativeBid += row.bid;
      cumulativeAsk += row.ask;
      return [
        { text: (key * state.rowSize).toFixed(decimals) },
        { text: String(row.bid) },
        { text: String(row.ask) },
        { text: String(cumulativeBid) },
        { text: String(cumulativeAsk) },
      ];
    }),
  ];
}

function footprintRows(state: FootprintState): { text: string }[][] {
  if (state.ticks.length === 0) {
    const bar = state.bars[state.bars.length - 1];
    if (!bar) return [];
    return [
      [{ text: 'Price' }, { text: 'Open' }, { text: 'High' }, { text: 'Low' }, { text: 'Close' }, { text: 'Volume' }],
      [{ text: String(bar.time) }, { text: String(bar.open) }, { text: String(bar.high) }, { text: String(bar.low) }, { text: String(bar.close) }, { text: String(bar.volume ?? 0) }],
    ];
  }

  const last = state.bars.length - 1;
  const bar = state.bars[last];
  if (!bar) return [];
  const start = bar.time;
  const end = last > 0 ? bar.time - state.bars[last - 1]!.time + bar.time : bar.time + 60;
  const rows = new Map<number, { bid: number; ask: number }>();
  for (const tick of state.ticks) {
    const time = Math.floor(tick.timeMs / 1000);
    if (time < start || time >= end) continue;
    const key = Math.round(tick.bid / state.rowSize);
    const row = rows.get(key) ?? { bid: 0, ask: 0 };
    row.bid += tick.bidVolume;
    row.ask += tick.askVolume;
    rows.set(key, row);
  }

  const decimals = priceDecimals(state.rowSize);
  const prices = [...rows.keys()].sort((a, b) => a - b).slice(-40);
  return [
    [{ text: 'Price' }, { text: 'Bid' }, { text: 'Ask' }, { text: 'Total' }],
    ...prices.map(key => {
      const row = rows.get(key)!;
      return [
        { text: (key * state.rowSize).toFixed(decimals) },
        { text: String(row.bid) },
        { text: String(row.ask) },
        { text: String(row.bid + row.ask) },
      ];
    }),
  ];
}

const colorInput = {
  key: 'color',
  type: 'color',
  label: 'Color',
  default: '#2962ff',
} as const;

const imbalanceColorInput = {
  key: 'color2',
  type: 'color',
  label: 'Color',
  default: '#ff9800',
} as const;

const baseOrderFlowIndicators: IndicatorDescriptor[] = [
  {
    id: 'order-flow-cvd',
    name: 'Order Flow CVD',
    category: 'Order Flow',
    placement: 'pane',
    inputs: [colorInput],
    plots: [{ key: 'cvd', type: 'line', title: 'CVD', colorKey: 'color', style: { lineWidth: 1.5 } }],
    calc: (bars, _settings, store): IndicatorValues => ({ cvd: orderFlowCvd(bars, store) }),
    levels: () => [{ price: 0, color: '#787b86', title: 'Zero', dashed: true }],
  },
  {
    id: 'order-flow-delta',
    name: 'Order Flow Delta',
    category: 'Order Flow',
    placement: 'pane',
    inputs: [colorInput, imbalanceColorInput],
    plots: [
      { key: 'delta', type: 'line', title: 'Delta', colorKey: 'color', style: { lineWidth: 1.5 } },
      { key: 'imbalance', type: 'line', title: 'Imbalance', colorKey: 'color2', style: { lineWidth: 1 } },
    ],
    calc: (bars, _settings, store): IndicatorValues => ({
      delta: orderFlowDelta(bars, store),
      imbalance: orderFlowImbalance(bars, store),
    }),
    levels: () => [
      { price: 0, color: '#787b86', title: 'Zero', dashed: true },
      { price: 1, color: '#787b86', title: '+1', dashed: true },
      { price: -1, color: '#787b86', title: '-1', dashed: true },
    ],
  },
  {
    id: 'order-flow-imbalance',
    name: 'Order Flow Imbalance',
    category: 'Order Flow',
    placement: 'pane',
    inputs: [imbalanceColorInput],
    plots: [{ key: 'imbalance', type: 'line', title: 'Imbalance', colorKey: 'color', style: { lineWidth: 1.5 } }],
    calc: (bars, _settings, store): IndicatorValues => ({ imbalance: orderFlowImbalance(bars, store) }),
    levels: () => [
      { price: 0, color: '#787b86', title: 'Zero', dashed: true },
      { price: 1, color: '#787b86', title: '+1', dashed: true },
      { price: -1, color: '#787b86', title: '-1', dashed: true },
    ],
  },
  {
    id: 'order-flow-footprint',
    name: 'Order Flow Footprint',
    category: 'Order Flow',
    placement: 'pane',
    inputs: [colorInput],
    plots: [{ key: 'delta', type: 'line', title: 'Delta', colorKey: 'color', style: { lineWidth: 1.5 } }],
    calc: (bars, _settings, store, ctx): IndicatorValues => {
      footprintState = { bars, ticks: tickTicks(store), rowSize: ctx?.tickSize ?? 0.01 };
      return { delta: orderFlowDelta(bars, store) };
    },
    table: () => (footprintState ? { rows: footprintRows(footprintState) } : null),
    levels: () => [{ price: 0, color: '#787b86', title: 'Zero', dashed: true }],
  },
  {
    id: 'order-flow-depth',
    name: 'Order Flow Depth',
    category: 'Order Flow',
    placement: 'pane',
    inputs: [colorInput],
    plots: [{ key: 'imbalance', type: 'line', title: 'Imbalance', colorKey: 'color', style: { lineWidth: 1.5 } }],
    calc: (bars, _settings, store, ctx): IndicatorValues => {
      depthState = { bars, ticks: tickTicks(store), rowSize: ctx?.tickSize ?? 0.01 };
      return { imbalance: orderFlowImbalance(bars, store) };
    },
    table: () => (depthState ? { rows: depthRows(depthState) } : null),
    levels: () => [{ price: 0, color: '#787b86', title: 'Zero', dashed: true }],
  },
];

function withTicks(descriptor: IndicatorDescriptor): IndicatorDescriptor {
  return {
    ...descriptor,
    attach: (ctx) => attachOrderFlowTicks(ctx.store, ctx.symbol, ctx.requestRecompute),
  };
}

export const orderFlowIndicators = baseOrderFlowIndicators.map(withTicks);

export function registerOrderFlowIndicators(): void {
  for (const descriptor of orderFlowIndicators) registerIndicator(descriptor);
}

function attachTicks(store: Record<string, unknown>, symbol: string | undefined): void {
  store.ticks = getOrderFlowTicks(symbol);
}

export function attachOrderFlowTicks(
  store: Record<string, unknown>,
  symbol: (() => string | undefined) | undefined,
  requestRecompute: () => void,
): () => void {
  const sync = () => {
    attachTicks(store, symbol?.());
    requestRecompute();
  };
  sync();
  return subscribeOrderFlowTicks(sync);
}