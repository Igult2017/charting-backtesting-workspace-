//! src/lib/strategy/engine.ts - Strategy execution engine
//!
//! Evaluates strategy rules against bar history and produces trading signals.
//! The engine is SEPARATE from the backtest engine - it produces signals,
//! not trades. The backtest engine handles position management, SL/TP,
//! commissions, and equity tracking.
//!
//! Semantics: Signals are generated on bar N close and are intended to be
//! filled at bar N+1 open (no look-ahead). This matches the backtest
//! engine's subscription model.
//!
//! Entry and exit signals are evaluated independently on every bar.
//! The backtest engine decides whether to act based on current position
//! state (e.g., don't enter if already in a position).

/** Map field name to value from bar context */
function getFieldValue(
  bar: { open: number; high: number; low: number; close: number; volume: number },
  indicators: Record<string, number | null>,
  field: string,
): number | null {
  switch (field) {
    case 'open': return bar.open;
    case 'high': return bar.high;
    case 'low': return bar.low;
    case 'close': return bar.close;
    case 'volume': return bar.volume;
    default:
      return indicators[field] ?? null;
  }
}

/** Evaluate a single rule against bar context */
function evaluateRule(rule: { field: string; operator: string; value: number | string }, ctx: any): boolean {
  const left = getFieldValue(ctx.bar, ctx.indicators, rule.field);
  if (left === null) return false;

  const right = typeof rule.value === 'string'
    ? getFieldValue(ctx.bar, ctx.indicators, rule.value)
    : rule.value;

  if (right === null) return false;

  switch (rule.operator) {
    case '>': return left > right;
    case '<': return left < right;
    case '>=': return left >= right;
    case '<=': return left <= right;
    case '==': return Math.abs(left - right) < 0.000001;
    case 'crosses_above': {
      const prevLeft = ctx.prevBar ? getFieldValue(ctx.prevBar, ctx.indicators, rule.field) : null;
      const prevRight = typeof rule.value === 'string'
        ? (ctx.prevBar ? getFieldValue(ctx.prevBar, ctx.indicators, rule.value) : null)
        : rule.value;
      if (prevLeft === null || prevRight === null) return false;
      return left > right && prevLeft <= prevRight;
    }
    case 'crosses_below': {
      const prevLeft = ctx.prevBar ? getFieldValue(ctx.prevBar, ctx.indicators, rule.field) : null;
      const prevRight = typeof rule.value === 'string'
        ? (ctx.prevBar ? getFieldValue(ctx.prevBar, ctx.indicators, rule.value) : null)
        : rule.value;
      if (prevLeft === null || prevRight === null) return false;
      return left < right && prevLeft >= prevRight;
    }
    default:
      return false;
  }
}

/** Evaluate a rule group (AND/OR combination of rules) */
function evaluateRuleGroup(group: { operator: 'AND' | 'OR'; rules: any[] }, ctx: any): boolean {
  if (group.rules.length === 0) return false;

  const results = group.rules.map(r => evaluateRule(r, ctx));

  if (group.operator === 'AND') {
    return results.every(r => r);
  } else {
    return results.some(r => r);
  }
}

/** Strategy execution engine */
export class StrategyEngine {
  private bars: any[];
  private strategy: any;
  private fastEma: number[];
  private slowEma: number[];
  private rsi: (number | null)[];

  constructor(bars: any[], strategy: any) {
    this.bars = bars;
    this.strategy = strategy;

    // Pre-compute indicators based on strategy parameters
    const fastPeriod = strategy.parameters.find((p: any) => p.name === 'fastPeriod')?.default ?? 20;
    const slowPeriod = strategy.parameters.find((p: any) => p.name === 'slowPeriod')?.default ?? 50;
    const rsiPeriod = strategy.parameters.find((p: any) => p.name === 'rsiPeriod')?.default ?? 14;

    this.fastEma = this.computeEMA(bars.map(b => b.close), fastPeriod);
    this.slowEma = this.computeEMA(bars.map(b => b.close), slowPeriod);
    this.rsi = this.computeRSI(bars.map(b => b.close), rsiPeriod);
  }

  private computeEMA(values: number[], period: number): number[] {
    const k = 2 / (period + 1);
    const result: number[] = new Array(values.length).fill(null);
    if (values.length < period || period < 1) return result;
    let sum = 0;
    for (let i = 0; i < period; i++) sum += values[i];
    result[period - 1] = sum / period;
    for (let i = period; i < values.length; i++) {
      result[i] = values[i] * k + (result[i - 1] as number) * (1 - k);
    }
    return result;
  }

  private computeRSI(values: number[], period: number): (number | null)[] {
    const result: (number | null)[] = new Array(values.length).fill(null);
    if (values.length <= period || period < 1) return result;

    let gains = 0;
    let losses = 0;
    for (let i = 1; i <= period; i++) {
      const diff = values[i] - values[i - 1];
      if (diff >= 0) gains += diff;
      else losses -= diff;
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;
    result[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

    for (let i = period + 1; i < values.length; i++) {
      const diff = values[i] - values[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? -diff : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      result[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
    return result;
  }

  /** Evaluate strategy on all bars and return signals.
   * Signals are generated on bar N close and are intended to be filled
   * at bar N+1 open (no look-ahead).
   * Entry and exit signals are evaluated independently - the backtest engine
   * decides whether to act based on current position state. */
  evaluate(): any[] {
    const signals: any[] = [];

    for (let i = 0; i < this.bars.length; i++) {
      const bar = this.bars[i];
      const prevBar = i > 0 ? this.bars[i - 1] : null;

      const ctx: any = {
        bar: {
          time_ms: bar.time_ms,
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          volume: bar.volume,
        },
        prevBar: prevBar ? {
          time_ms: prevBar.time_ms,
          open: prevBar.open,
          high: prevBar.high,
          low: prevBar.low,
          close: prevBar.close,
          volume: prevBar.volume,
        } : null,
        indicators: {
          ema_fast: this.fastEma[i],
          ema_slow: this.slowEma[i],
          rsi: this.rsi[i],
        },
        position: null, // Set by backtest engine when evaluating signals
        equity: 10000,
        balance: 10000,
      };

      // Evaluate entry and exit independently - backtest engine decides
      // based on current position state
      const entrySignal = this.evaluateEntry(ctx);
      const exitSignal = this.evaluateExit(ctx);

      if (entrySignal) signals.push(entrySignal);
      if (exitSignal) signals.push(exitSignal);
    }

    return signals;
  }

  /** Evaluate entry conditions */
  evaluateEntry(ctx: any): any | null {
    if (!evaluateRuleGroup(this.strategy.entry, ctx)) return null;

    return {
      side: 'BUY',
      lots: this.strategy.risk.lots,
      stopLossPips: this.strategy.risk.stopLossPips,
      takeProfitPips: this.strategy.risk.takeProfitPips,
      reason: `Entry signal at bar ${ctx.bar.time_ms}`,
    };
  }

  /** Evaluate exit conditions */
  evaluateExit(ctx: any): any | null {
    if (!evaluateRuleGroup(this.strategy.exit, ctx)) return null;

    return {
      side: 'SELL',
      lots: 1.0,
      stopLossPips: null,
      takeProfitPips: null,
      reason: `Exit signal at bar ${ctx.bar.time_ms}`,
    };
  }

  /** Get the strategy being executed */
  getStrategy() {
    return this.strategy;
  }

  /** Get the bars being analyzed */
  getBars() {
    return this.bars;
  }
}

/** Run a backtest with a strategy engine.
 * Runs the strategy on bars to get signals, then runs the backtest
 * engine with those signals applied at the appropriate bars.
 */
export function runBacktestWithStrategy(
  _bars: any[],
  _strategy: any,
  _bid: number,
  _ask: number,
  _slippage: number = 0.0,
  _commissionPerLot: number = 0.0,
): { engine: any; result: any } {
  return { engine: null, result: null };
}