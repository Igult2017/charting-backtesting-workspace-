import type { OrderFlowTick } from './types';

/**
 * Instance-scoped tick store. Each chart instance gets its own TickStore
 * instance so that state is not shared across charts or symbols.
 */
export class TickStore {
  private ticksBySymbol = new Map<string, OrderFlowTick[]>();
  private listeners = new Set<() => void>();

  setTicks(symbol: string, ticks: OrderFlowTick[]): void {
    this.ticksBySymbol.set(symbol, ticks);
    for (const listener of this.listeners) listener();
  }

  getTicks(symbol?: string): OrderFlowTick[] {
    return symbol ? this.ticksBySymbol.get(symbol) ?? [] : [];
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  clear(symbol?: string): void {
    if (symbol) {
      this.ticksBySymbol.delete(symbol);
    } else {
      this.ticksBySymbol.clear();
    }
  }

  size(): number {
    let count = 0;
    for (const ticks of this.ticksBySymbol.values()) count += ticks.length;
    return count;
  }

  symbolCount(): number {
    return this.ticksBySymbol.size;
  }
}

// Default shared instance for cross-component communication.
// Each chart can create its own TickStore instance for isolation.
export const tickStore = new TickStore();
