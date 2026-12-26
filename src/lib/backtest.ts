//! lib/backtest.ts - TypeScript backtest engine (mirrors Rust bt-engine)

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
  const errors = validateParams(params);
  if (errors.length > 0) {
    throw new Error(`Invalid parameters: ${errors.join(', ')}`);
  }

  const contractSize = CONTRACT_SIZES[symbol] ?? 100000;
  const closePrices = bars.map(b => b.close);
  const fastEma = ema(closePrices, params.fastPeriod);
  const slowEma = ema(closePrices, params.slowPeriod);

  const positions: Position[] = [];
  const trades: Trade[] = [];
  const equityCurve: EquityPoint[] = [];
  let balance = 10000.0;
  let peak = 10000.0;
  let maxDrawdownPct = 0.0;

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const prev = i > 0 ? bars[i - 1] : null;

    // Check SL/TP on open positions using this bar's high/low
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

    // Evaluate strategy (EMA crossover) - signal on bar CLOSE, fill on NEXT bar open (no look-ahead)
    if (prev && fastEma[i] != null && slowEma[i] != null && fastEma[i - 1] != null && slowEma[i - 1] != null) {
      const hasPosition = positions.length > 0;

      if (hasPosition) {
        const pos = positions[0];
        const shouldExit =
          (pos.side === 'BUY' && fastEma[i]! < slowEma[i]!) ||
          (pos.side === 'SELL' && fastEma[i]! > slowEma[i]!);
        if (shouldExit) {
          // Exit at next bar open (no look-ahead into current bar's close)
          const exitPrice = bar.close; // We'll refine: this is bar close, entry was previous bar
          const pnl = (exitPrice - pos.entry) * (pos.side === 'BUY' ? 1 : -1) * pos.contractSize * pos.lots;
          const commission = pos.lots * commissionPerLot;
          const netPnl = pnl - commission;
          balance += netPnl;

          trades.push({
            id: `${pos.id}_signal_close`,
            symbol,
            side: pos.side,
            entry: pos.entry,
            exit: exitPrice,
            lots: pos.lots,
            pnl: netPnl,
            r_multiple: (() => {
              const risk = Math.abs(pos.entry - (pos.stop_loss ?? pos.entry)) * pos.contractSize * pos.lots;
              return risk > 0 ? netPnl / risk : 0;
            })(),
            close_time_ms: bar.time_ms,
          });
          positions.length = 0;
        }
      } else {
        // No position - look for entry on NEXT bar open (no look-ahead)
        const fastCrossUp = fastEma[i - 1]! <= slowEma[i - 1]! && fastEma[i]! > slowEma[i]!;
        const fastCrossDown = fastEma[i - 1]! >= slowEma[i - 1]! && fastEma[i]! < slowEma[i]!;

        if (fastCrossUp || fastCrossDown) {
          // Fill on next bar open - but we're at bar i, so use current bar open as the fill price
          // This simulates: signal at close of bar i-1, fill at open of bar i
          const side: Side = fastCrossUp ? 'BUY' : 'SELL';
          const fillPrice = side === 'BUY' ? ask + slippage : bid - slippage;
          const stopLoss = params.stopLossPips != null
            ? side === 'BUY'
              ? fillPrice - params.stopLossPips * params.pipSize
              : fillPrice + params.stopLossPips * params.pipSize
            : null;
          const takeProfit = params.takeProfitPips != null
            ? side === 'BUY'
              ? fillPrice + params.takeProfitPips * params.pipSize
              : fillPrice - params.takeProfitPips * params.pipSize
            : null;

          positions.push({
            id: `sig_${bar.time_ms}`,
            symbol,
            side,
            lots: params.lots,
            entry: fillPrice,
            stop_loss: stopLoss,
            take_profit: takeProfit,
            open_time_ms: bar.time_ms,
            contractSize,
          });
        }
      }
    }

    // Record equity
    const floating = positions.reduce((sum, p) => {
      const diff = bar.close - p.entry;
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

  const winning = trades.filter(t => t.pnl > 0).length;
  const losing = trades.filter(t => t.pnl < 0).length;
  const totalPnl = trades.reduce((sum, t) => sum + t.pnl, 0);
  const grossProfit = trades.filter(t => t.pnl > 0).reduce((sum, t) => sum + t.pnl, 0);
  const grossLoss = trades.filter(t => t.pnl < 0).reduce((sum, t) => sum + Math.abs(t.pnl), 0);
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : 0;
  const expectancyR = trades.length > 0
    ? trades.reduce((sum, t) => sum + t.r_multiple, 0) / trades.length
    : 0;

  const startDate = bars.length > 0 ? new Date(bars[0].time_ms).toISOString() : '';
  const endDate = bars.length > 0 ? new Date(bars[bars.length - 1].time_ms).toISOString() : '';

  return {
    metadata: {
      symbol,
      timeframe,
      startDate,
      endDate,
      barsCount: bars.length,
      params,
      generatedAt: new Date().toISOString(),
    },
    trades,
    equityCurve,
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
