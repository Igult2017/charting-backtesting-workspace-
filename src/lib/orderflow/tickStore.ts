import type { OrderFlowTick } from './types';

const ticksBySymbol = new Map<string, OrderFlowTick[]>();
const listeners = new Set<() => void>();

export function setOrderFlowTicks(symbol: string, ticks: OrderFlowTick[]): void {
  ticksBySymbol.set(symbol, ticks);
  for (const listener of listeners) listener();
}

export function getOrderFlowTicks(symbol?: string): OrderFlowTick[] {
  return symbol ? ticksBySymbol.get(symbol) ?? [] : [];
}

export function subscribeOrderFlowTicks(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}