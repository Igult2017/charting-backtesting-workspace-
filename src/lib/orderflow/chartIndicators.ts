import { registerIndicator } from 'openalgo-charts';
import type { Bar, IndicatorDescriptor, IndicatorValues } from 'openalgo-charts';
import type { OrderFlowTick } from './types';
import { cumulative, deltas, imbalances, volumes } from './orderFlowSeries';
import { TickStore, tickStore } from './tickStore';

interface Volumes {
  buy: number;
  sell: number;
}

function tickTicks(store: Record<string, unknown>): readonly OrderFlowTick[] {
  return (store as Record<string, unknown> & { ticks?: readonly OrderFlowTick[] }).ticks ?? [];
}

function series(bars: readonly Bar[], ticks: readonly OrderFlowTick[]): Volumes[] {
  return volumes(bars, ticks);
}

function orderFlowCvd(bars: readonly Bar[], ticks: readonly OrderFlowTick[]): number[] {
  return cumulative(series(bars, ticks));
}

function orderFlowDelta(bars: readonly Bar[], ticks: readonly OrderFlowTick[]): number[] {
  return deltas(series(bars, ticks));
}

function orderFlowImbalance(bars: readonly Bar[], ticks: readonly OrderFlowTick[]): number[] {
  return imbalances(series(bars, ticks));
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
    calc: (bars, _settings, store): IndicatorValues => ({ cvd: orderFlowCvd(bars, tickTicks(store)) }),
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
      delta: orderFlowDelta(bars, tickTicks(store)),
      imbalance: orderFlowImbalance(bars, tickTicks(store)),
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
    calc: (bars, _settings, store): IndicatorValues => ({ imbalance: orderFlowImbalance(bars, tickTicks(store)) }),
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
    calc: (bars, _settings, store): IndicatorValues => {
      return { delta: orderFlowDelta(bars, tickTicks(store)) };
    },
    table: () => null,
    levels: () => [{ price: 0, color: '#787b86', title: 'Zero', dashed: true }],
  },
  {
    id: 'order-flow-depth',
    name: 'Order Flow Depth',
    category: 'Order Flow',
    placement: 'pane',
    inputs: [colorInput],
    plots: [{ key: 'imbalance', type: 'line', title: 'Imbalance', colorKey: 'color', style: { lineWidth: 1.5 } }],
    calc: (bars, _settings, store): IndicatorValues => {
      return { imbalance: orderFlowImbalance(bars, tickTicks(store)) };
    },
    table: () => null,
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
  const tickStoreInstance = tickStore;
  if (symbol) {
    const existing = tickStoreInstance.getTicks(symbol);
    if (existing.length > 0) {
      // Already populated by Chart.tsx via tickStore.setTicks()
    }
  }
  (store as Record<string, unknown> & { _tickStore?: TickStore })._tickStore = tickStoreInstance;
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
  const tickStore = (store as Record<string, unknown> & { _tickStore?: TickStore })._tickStore!;
  return tickStore.subscribe(sync);
}
