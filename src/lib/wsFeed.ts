import type { Bar, DataFeed, BarsRequest, UnsubscribeFn, SymbolMatch, SymbolSearchRequest } from 'openalgo-charts';

/** WebSocket replay feed: connects to bt-server /api/v1/replay and streams delta frames. */
export class WsReplayFeed implements DataFeed {
  private ws: WebSocket | null = null;
  private handlers = new Map<string, (bar: Bar) => void>();
  private url: string;

  constructor(url = 'ws://localhost:3030/api/v1/replay') {
    this.url = url;
  }

  async getBars(_req: BarsRequest): Promise<Bar[]> {
    // History is seeded by the server on session creation; WS replays deltas only.
    return [];
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(e);
      this.ws.onmessage = (ev) => {
        try {
          const frame = JSON.parse(ev.data as string);
          this.handleFrame(frame);
        } catch {
          // ignore malformed frames
        }
      };
      this.ws.onclose = () => {
        this.handlers.clear();
      };
    });
  }

  disconnect(): void {
    this.ws?.close();
    this.ws = null;
  }

  private handleFrame(frame: any): void {
    const bars = frame.bars ?? {};
    for (const [tf, arr] of Object.entries(bars)) {
      const handler = this.handlers.get(tf);
      if (!handler || !Array.isArray(arr)) continue;
      for (const b of arr) {
        if (b.length >= 6) {
          handler({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 0 });
        }
      }
    }
  }

  subscribeBars(req: BarsRequest, onBar: (bar: Bar) => void): UnsubscribeFn {
    this.handlers.set(req.interval, onBar);
    this.send({ type: 'history', symbol: req.symbol, interval: req.interval, from: req.from, to: req.to, countBack: req.countBack });
    return () => {
      this.handlers.delete(req.interval);
    };
  }

  send(msg: any): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  play(speed = 10): void {
    this.send({ type: 'play', speed });
  }

  pause(): void {
    this.send({ type: 'pause' });
  }

  step(unit: 'bar' | 'tick' = 'bar'): void {
    this.send({ type: 'step', unit });
  }

  seek(tsUtcMs: number): void {
    this.send({ type: 'seek', ts_utc_ms: tsUtcMs });
  }

  placeOrder(side: 'buy' | 'sell', qty: number, sl?: number, tp?: number): void {
    this.send({ type: 'order', side, qty, sl, tp });
  }

  async searchSymbols(_request: SymbolSearchRequest): Promise<SymbolMatch[]> {
    return [];
  }
}
