//! lib/backtest.ts - TypeScript backtest engine (mirrors Rust bt-engine)
//! CORRECT: next-bar fills (no look-ahead), commission on entry AND exit,
//! per-bar quotes, finalize open positions at end, SL/TP tested on entry bar.
//!
//! Semantics: On bar N close we evaluate the strategy and set a pending
//! entry/exit. On bar N+1 open we FILL the pending order at bar N+1's open.
//! This guarantees no look-ahead: a signal generated on bar N's close can
//! only be filled at bar N+1's open or later.

export type Side = 'BUY' | 'SELL';

export interface Bar {
  time_ms: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Position {
  id: string;
  symbol: string;
  side: Side;
  lots: number;
  entry: number;
  stop_loss: number | null;
  take_profit: number | null;
  open_time_ms: number;
  contractSize: number;
}

export interface Trade {
  id: string;
  symbol: string;
  side: Side;
  entry: number;
  exit: number;
  lots: number;
  pnl: number;
  r_multiple: number;
  close_time_ms: number;
}

export interface EquityPoint {
  time_ms: number;
  equity: number;
  balance: number;
  floating: number;
  drawdown_pct: number;
}

export interface StrategyParams {
  fastPeriod: number;
  slowPeriod: number;
  lots: number;
  stopLossPips: number | null;
  takeProfitPips: number | null;
  pipSize: number;
}

export interface BacktestMetadata {
  symbol: string;
  timeframe: string;
  startDate: string;
  endDate: string;
  barsCount: number;
  params: StrategyParams;
  generatedAt: string;
}

export interface BacktestResult {
  metadata: BacktestMetadata;
  trades: Trade[];
  equityCurve: EquityPoint[];
  maxDrawdownPct: number;
  totalPnl: number;
  winRate: number;
  profitFactor: number;
  expectancyR: number;
  totalTrades: number;
  winning: number;
  losing: number;
}

const CONTRACT_SIZES: Record<string, number> = {
  EURUSD: 100000,
  GBPUSD: 100000,
  AUDUSD: 100000,
  GBPJPY: 100000,
  XAUUSD: 100,
  NAS100: 1,
  SPX500: 1,
  BTCUSD: 1,
};

export function ema(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const result: number[] = new Array(values.length).fill(null);
  if (values.length < period || period < 1) return result;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  result[period - 1] = sum / period;
  for (let i = period; i < values.length; i++) {
    result[i] = values[i] * k + result[i - 1]! * (1 - k);
  }
  return result;
}

export function validateParams(p: StrategyParams): string[] {
  const errors: string[] = [];
  if (p.fastPeriod < 1) errors.push('fastPeriod must be >= 1');
  if (p.slowPeriod < 1) errors.push('slowPeriod must be >= 1');
  if (p.fastPeriod >= p.slowPeriod) errors.push('fastPeriod must be < slowPeriod');
  if (p.lots <= 0) errors.push('lots must be > 0');
  if (p.stopLossPips != null && p.stopLossPips <= 0) errors.push('stopLossPips must be > 0');
  if (p.takeProfitPips != null && p.takeProfitPips <= 0) errors.push('takeProfitPips must be > 0');
  if (p.pipSize <= 0) errors.push('pipSize must be > 0');
  return errors;
}

export function createBacktestEngine(
  symbol: string,
  timeframe: string,
  params: StrategyParams,
  bid: number,
  ask: number,
  slippage: number = 0.0,
  commissionPerLot: number = 0.0,
) {
  // bid/ask are kept for API compatibility; next-bar fill uses this bar's open + slippage
  void bid;
  void ask;
  const errors = validateParams(params);
  if (errors.length > 0) {
    throw new Error(`Invalid parameters: ${errors.join(', ')}`);
  }

  const contractSize = CONTRACT_SIZES[symbol] ?? 100000;

  // State
  const positions: Position[] = [];
  const trades: Trade[] = [];
  const equityCurve: EquityPoint[] = [];
  let balance = 10000.0;
  let peak = 10000.0;
  let maxDrawdownPct = 0.0;
  let barIndex = -1;

  // EMA state (incremental)
  let fastPrev: number | null = null;
  let slowPrev: number | null = null;
  let fastK = 2 / (params.fastPeriod + 1);
  let slowK = 2 / (params.slowPeriod + 1);
  let fastEma: number | null = null;
  let slowEma: number | null = null;

  // Pending entry signal from previous bar's close, filled at THIS bar's open
  let pendingEntry: {
    side: Side;
    lots: number;
    stopLossPips: number | null;
    takeProfitPips: number | null;
  } | null = null;

  // Pending exit signal from previous bar's close, filled at THIS bar's open
  let pendingExit = false;

  function processBar(bar: Bar): void {
    barIndex++;
    const close = bar.close;
    const open = bar.open;

    // === STEP 1: Fill pending entry from PREVIOUS bar at THIS bar's open ===
    if (pendingEntry) {
      const { side, lots, stopLossPips, takeProfitPips } = pendingEntry;
      const fillPrice = side === 'BUY' ? open + slippage : open - slippage;
      const stop_loss = stopLossPips != null
        ? side === 'BUY'
          ? fillPrice - stopLossPips * params.pipSize
          : fillPrice + stopLossPips * params.pipSize
        : null;
      const take_profit = takeProfitPips != null
        ? side === 'BUY'
          ? fillPrice + takeProfitPips * params.pipSize
          : fillPrice - takeProfitPips * params.pipSize
        : null;
      positions.push({
        id: `sig_${bar.time_ms}`,
        symbol,
        side,
        lots,
        entry: fillPrice,
        stop_loss,
        take_profit,
        open_time_ms: bar.time_ms,
        contractSize,
      });
      // Commission on ENTRY
      balance -= lots * commissionPerLot;
      pendingEntry = null;
    }

    // === STEP 2: Check SL/TP on open positions using THIS bar's high/low ===
    const remaining: Position[] = [];
    for (const pos of positions) {
      let hit: { price: number; type: 'SL' | 'TP' } | null = null;

      if (pos.side === 'BUY') {
        if (pos.stop_loss != null && bar.low <= pos.stop_loss) {
          hit = { price: pos.stop_loss, type: 'SL' };
        } else if (pos.take_profit != null && bar.high >= pos.take_profit) {
          hit = { price: pos.take_profit, type: 'TP' };
        }
      } else {
        if (pos.stop_loss != null && bar.high >= pos.stop_loss) {
          hit = { price: pos.stop_loss, type: 'SL' };
        } else if (pos.take_profit != null && bar.low <= pos.take_profit) {
          hit = { price: pos.take_profit, type: 'TP' };
        }
      }

      if (hit) {
        const pnl = (hit.price - pos.entry) * (pos.side === 'BUY' ? 1 : -1) * pos.contractSize * pos.lots;
        const commission = pos.lots * commissionPerLot;
        const netPnl = pnl - commission;
        balance += netPnl;

        trades.push({
          id: `${pos.id}_close`,
          symbol,
          side: pos.side,
          entry: pos.entry,
          exit: hit.price,
          lots: pos.lots,
          pnl: netPnl,
          r_multiple: (() => {
            const risk = Math.abs(pos.entry - (pos.stop_loss ?? pos.entry)) * pos.contractSize * pos.lots;
            return risk > 0 ? netPnl / risk : 0;
          })(),
          close_time_ms: bar.time_ms,
        });
      } else {
        remaining.push(pos);
      }
    }
    positions.length = 0;
    positions.push(...remaining);

    // === STEP 3: Handle pending exit from previous bar at THIS bar's open ===
    if (pendingExit && positions.length > 0) {
      const exitingPos = positions[0];
      const fillPrice = open; // exit at this bar's open
      const pnl = (fillPrice - exitingPos.entry) * (exitingPos.side === 'BUY' ? 1 : -1) * exitingPos.contractSize * exitingPos.lots;
      const commission = exitingPos.lots * commissionPerLot;
      const netPnl = pnl - commission;
      balance += netPnl;

      trades.push({
        id: `${exitingPos.id}_signal_close`,
        symbol,
        side: exitingPos.side,
        entry: exitingPos.entry,
        exit: fillPrice,
        lots: exitingPos.lots,
        pnl: netPnl,
        r_multiple: (() => {
          const risk = Math.abs(exitingPos.entry - (exitingPos.stop_loss ?? exitingPos.entry)) * exitingPos.contractSize * exitingPos.lots;
          return risk > 0 ? netPnl / risk : 0;
        })(),
        close_time_ms: bar.time_ms,
      });
      positions.shift();
      pendingExit = false;
    }

    // === STEP 4: Update EMAs incrementally ===
    if (fastEma === null) {
      fastEma = close;
      slowEma = close;
    } else {
      fastEma = close * fastK + fastEma! * (1 - fastK);
      slowEma = close * slowK + slowEma! * (1 - slowK);
    }
    const fEma = fastEma!;
    const sEma = slowEma!;

    // === STEP 5: Evaluate strategy (EMA crossover) - signal on bar CLOSE ===
    // Signal fills at NEXT bar's open via pendingEntry/pendingExit
    if (fastPrev != null && slowPrev != null && fEma != null && sEma != null) {
      const hasPosition = positions.length > 0;

      if (hasPosition) {
        const pos = positions[0];
        const shouldExit =
          (pos.side === 'BUY' && fEma < sEma) ||
          (pos.side === 'SELL' && fEma > sEma);
        if (shouldExit) {
          pendingExit = true;
        }
      } else {
        const fastCrossUp = fastPrev <= slowPrev && fEma > sEma;
        const fastCrossDown = fastPrev >= slowPrev && fEma < sEma;

        if (fastCrossUp || fastCrossDown) {
          pendingEntry = {
            side: fastCrossUp ? 'BUY' : 'SELL',
            lots: params.lots,
            stopLossPips: params.stopLossPips,
            takeProfitPips: params.takeProfitPips,
          };
        }
      }
    }

    fastPrev = fastEma;
    slowPrev = slowEma;

    // === STEP 6: Record equity ===
    const floating = positions.reduce((sum, p) => {
      const diff = close - p.entry;
      return sum + diff * (p.side === 'BUY' ? 1 : -1) * p.contractSize * p.lots;
    }, 0);
    const equity = balance + floating;
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    equityCurve.push({
      time_ms: bar.time_ms,
      equity,
      balance,
      floating,
      drawdown_pct: dd,
    });
  }

  // Finalize any open positions at the end (mark-to-market at last close)
  function finalize(finalClose: number): void {
    for (const pos of [...positions]) {
      const pnl = (finalClose - pos.entry) * (pos.side === 'BUY' ? 1 : -1) * pos.contractSize * pos.lots;
      const commission = pos.lots * commissionPerLot;
      const netPnl = pnl - commission;
      balance += netPnl;

      trades.push({
        id: `${pos.id}_finalize`,
        symbol,
        side: pos.side,
        entry: pos.entry,
        exit: finalClose,
        lots: pos.lots,
        pnl: netPnl,
        r_multiple: (() => {
          const risk = Math.abs(pos.entry - (pos.stop_loss ?? pos.entry)) * pos.contractSize * pos.lots;
          return risk > 0 ? netPnl / risk : 0;
        })(),
        close_time_ms: equityCurve[equityCurve.length - 1]?.time_ms ?? 0,
      });
    }
    positions.length = 0;
  }

  function getResult(finalClose?: number): BacktestResult | null {
    if (barIndex < 0) return null;

    if (finalClose != undefined) {
      finalize(finalClose);
    }

    const winning = trades.filter(t => t.pnl > 0).length;
    const losing = trades.filter(t => t.pnl < 0).length;
    const totalPnl = trades.reduce((sum, t) => sum + t.pnl, 0);
    const grossProfit = trades.filter(t => t.pnl > 0).reduce((sum, t) => sum + t.pnl, 0);
    const grossLoss = trades.filter(t => t.pnl < 0).reduce((sum, t) => sum + Math.abs(t.pnl), 0);
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : 0;
    const expectancyR = trades.length > 0
      ? trades.reduce((sum, t) => sum + t.r_multiple, 0) / trades.length
      : 0;

    const startDate = equityCurve.length > 0 ? new Date(equityCurve[0].time_ms).toISOString() : '';
    const endDate = equityCurve.length > 0 ? new Date(equityCurve[equityCurve.length - 1].time_ms).toISOString() : '';

    return {
      metadata: {
        symbol,
        timeframe,
        startDate,
        endDate,
        barsCount: barIndex + 1,
        params,
        generatedAt: new Date().toISOString(),
      },
      trades: [...trades],
      equityCurve: [...equityCurve],
      maxDrawdownPct,
      totalPnl,
      winRate: trades.length > 0 ? (winning / trades.length) * 100 : 0,
      profitFactor,
      expectancyR,
      totalTrades: trades.length,
      winning,
      losing,
    };
  }

  function reset(): void {
    positions.length = 0;
    trades.length = 0;
    equityCurve.length = 0;
    balance = 10000.0;
    peak = 10000.0;
    maxDrawdownPct = 0.0;
    barIndex = -1;
    fastPrev = null;
    slowPrev = null;
    fastEma = null;
    slowEma = null;
    pendingEntry = null;
    pendingExit = false;
  }

  return { processBar, getResult, reset, finalize, getBarIndex: () => barIndex };
}

export function runBacktest(
  bars: Bar[],
  symbol: string,
  timeframe: string,
  params: StrategyParams,
  bid: number,
  ask: number,
  slippage: number = 0.0,
  commissionPerLot: number = 0.0,
): BacktestResult {
  const engine = createBacktestEngine(symbol, timeframe, params, bid, ask, slippage, commissionPerLot);
  for (const bar of bars) {
    engine.processBar(bar);
  }
  const result = engine.getResult(bars[bars.length - 1].close);
  if (!result) throw new Error('No bars processed');
  return result;
}
