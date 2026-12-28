import type { OrderFlowTick } from './types';

export interface OrderFlowBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface OrderFlowVolumes {
  buy: number;
  sell: number;
}

function lastIndexAtOrBefore(bars: readonly OrderFlowBar[], time: number): number {
  let low = 0;
  let high = bars.length - 1;
  let result = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (bars[mid]!.time <= time) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return result;
}

export function volumesFromTicks(
  bars: readonly OrderFlowBar[],
  ticks: readonly OrderFlowTick[],
): OrderFlowVolumes[] | null {
  if (ticks.length === 0) return null;
  const result = bars.map(() => ({ buy: 0, sell: 0 }));
  let used = 0;
  for (const tick of ticks) {
    const index = lastIndexAtOrBefore(bars, Math.floor(tick.timeMs / 1000));
    if (index < 0) continue;
    result[index]!.buy += tick.askVolume;
    result[index]!.sell += tick.bidVolume;
    used += 1;
  }
  return used > 0 ? result : null;
}

export function volumesFromBars(bars: readonly OrderFlowBar[]): OrderFlowVolumes[] {
  return bars.map(bar => {
    const volume = bar.volume ?? 0;
    const buy = bar.close >= bar.open ? volume : 0;
    return { buy, sell: volume - buy };
  });
}

export function volumes(bars: readonly OrderFlowBar[], ticks: readonly OrderFlowTick[]): OrderFlowVolumes[] {
  return volumesFromTicks(bars, ticks) ?? volumesFromBars(bars);
}

export function cumulative(values: readonly OrderFlowVolumes[]): number[] {
  let total = 0;
  return values.map(item => {
    total += item.buy - item.sell;
    return total;
  });
}

export function deltas(values: readonly OrderFlowVolumes[]): number[] {
  return values.map(item => item.buy - item.sell);
}

export function imbalances(values: readonly OrderFlowVolumes[]): number[] {
  return values.map(item => {
    const total = item.buy + item.sell;
    return total > 0 ? (item.buy - item.sell) / total : 0;
  });
}