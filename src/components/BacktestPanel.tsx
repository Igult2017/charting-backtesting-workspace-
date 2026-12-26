import { useState } from 'react';
import { Play, Square } from 'lucide-react';
import { runBacktest, BacktestResult, StrategyParams } from '../lib/backtest';

interface BacktestPanelProps {
  symbol: string;
  bars: { time: number; open: number; high: number; low: number; close: number; volume: number }[];
  pip: number;
  bid: number;
  ask: number;
  onResult: (result: BacktestResult) => void;
}

export default function BacktestPanel({
  symbol,
  bars,
  pip,
  bid,
  ask,
  onResult,
}: BacktestPanelProps) {
  const [params, setParams] = useState<StrategyParams>({
    fastPeriod: 20,
    slowPeriod: 50,
    lots: 1.0,
    stopLossPips: 20,
    takeProfitPips: 40,
    pipSize: pip,
  });
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runBacktestClicked = () => {
    setError(null);
    setIsRunning(true);

    // Use setTimeout to allow UI to update loading state before blocking calculation
    setTimeout(() => {
      try {
        const bts = bars.map(b => ({
          time_ms: b.time,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume,
        }));

        const res = runBacktest(bts, symbol, '15m', params, bid, ask, 0.0001, 0.0);
        setResult(res);
        setError(null);
        onResult(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Backtest failed');
      } finally {
        setIsRunning(false);
      }
    }, 0);
  };

  return (
    <aside className="w-[320px] border-l flex flex-col shrink-0 overflow-hidden" style={{ backgroundColor: '#11151f', borderColor: '#1f2633' }}>
      <div className="h-[34px] border-b shrink-0 flex items-center justify-between px-2" style={{ borderColor: '#1f2633' }}>
        <span className="text-xs font-bold" style={{ color: '#e2e8f0' }}>Backtest</span>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {error && (
          <div className="p-2 text-[10px] text-red-400 bg-red-400/10 border border-red-400/20">
            {error}
          </div>
        )}

        <div className="space-y-2">
          <label className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: '#78849a' }}>Strategy</label>
          <select className="w-full px-2 py-1.5 text-xs border outline-none" style={{ backgroundColor: '#0b0e14', borderColor: '#1f2633', color: '#e2e8f0' }}>
            <option>EMA Crossover</option>
          </select>
        </div>

        <div className="space-y-2">
          <label className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: '#78849a' }}>Parameters</label>
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label className="text-[9px]" style={{ color: '#78849a' }}>Fast EMA</label>
              <input type="number" value={params.fastPeriod} onChange={e => setParams({ ...params, fastPeriod: parseInt(e.target.value) || 20 })} className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: '#0b0e14', borderColor: '#1f2633', color: '#e2e8f0' }} />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[9px]" style={{ color: '#78849a' }}>Slow EMA</label>
              <input type="number" value={params.slowPeriod} onChange={e => setParams({ ...params, slowPeriod: parseInt(e.target.value) || 50 })} className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: '#0b0e14', borderColor: '#1f2633', color: '#e2e8f0' }} />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[9px]" style={{ color: '#78849a' }}>Lots</label>
              <input type="number" step="0.1" value={params.lots} onChange={e => setParams({ ...params, lots: parseFloat(e.target.value) || 1 })} className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: '#0b0e14', borderColor: '#1f2633', color: '#e2e8f0' }} />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[9px]" style={{ color: '#78849a' }}>SL Pips</label>
              <input type="number" value={params.stopLossPips ?? 0} onChange={e => setParams({ ...params, stopLossPips: parseInt(e.target.value) || null })} className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: '#0b0e14', borderColor: '#1f2633', color: '#e2e8f0' }} />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[9px]" style={{ color: '#78849a' }}>TP Pips</label>
              <input type="number" value={params.takeProfitPips ?? 0} onChange={e => setParams({ ...params, takeProfitPips: parseInt(e.target.value) || null })} className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: '#0b0e14', borderColor: '#1f2633', color: '#e2e8f0' }} />
            </div>
          </div>
        </div>

        <div className="mt-4">
          <button onClick={runBacktestClicked} disabled={isRunning} className="w-full py-2 text-xs font-bold border cursor-pointer hover:opacity-90 disabled:opacity-50" style={{ backgroundColor: isRunning ? '#1f2633' : '#2962ff', color: '#fff', borderColor: '#1f2633' }}>
            {isRunning ? <Square size={14} /> : <Play size={14} />} Run Backtest
          </button>
        </div>

        {result && (
          <div className="mt-4 border-t pt-3 space-y-2">
            <label className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: '#78849a' }}>Results</label>
            <div className="grid grid-cols-2 gap-1 text-xs">
              <div>
                <div className="text-[10px]" style={{ color: '#78849a' }}>Total P&L</div>
                <div className="font-semibold" style={{ color: result.totalPnl >= 0 ? '#089981' : '#f23645' }}>
                  ${result.totalPnl.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-[10px]" style={{ color: '#78849a' }}>Max DD%</div>
                <div className="font-semibold" style={{ color: '#f23645' }}>{result.maxDrawdownPct.toFixed(2)}%</div>
              </div>
              <div>
                <div className="text-[10px]" style={{ color: '#78849a' }}>Win Rate</div>
                <div className="font-semibold" style={{ color: '#e2e8f0' }}>{result.winRate.toFixed(1)}%</div>
              </div>
              <div>
                <div className="text-[10px]" style={{ color: '#78849a' }}>Profit Factor</div>
                <div className="font-semibold" style={{ color: '#e2e8f0' }}>{result.profitFactor.toFixed(2)}</div>
              </div>
              <div>
                <div className="text-[10px]" style={{ color: '#78849a' }}>Trades</div>
                <div className="font-semibold" style={{ color: '#e2e8f0' }}>{result.totalTrades}</div>
              </div>
              <div>
                <div className="text-[10px]" style={{ color: '#78849a' }}>Expectancy R</div>
                <div className="font-semibold" style={{ color: '#e2e8f0' }}>{result.expectancyR.toFixed(2)}</div>
              </div>
            </div>
            <div className="text-[9px] text-muted-foreground mt-1" style={{ color: '#78849a' }}>
              {result.metadata.symbol} {result.metadata.timeframe} • {result.metadata.barsCount} bars
            </div>
          </div>
        )}
      </div>

      {result && (
        <div className="border-t p-3 shrink-0" style={{ borderColor: '#1f2633', backgroundColor: '#0b0e14' }}>
          <label className="text-[10px] uppercase tracking-wider font-semibold mb-2 block" style={{ color: '#78849a' }}>Recent Trades</label>
          <div className="max-h-48 overflow-y-auto">
            <table className="w-full text-[9px] border-collapse">
              <thead>
                <tr className="text-left" style={{ color: '#78849a' }}>
                  <th className="pb-1">Side</th>
                  <th className="pb-1 text-right">P&L</th>
                  <th className="pb-1 text-right">R</th>
                </tr>
              </thead>
              <tbody>
                {result.trades.slice(-10).map(t => (
                  <tr key={t.id} className="border-t" style={{ borderColor: '#1f2633' }}>
                    <td className="py-1" style={{ color: t.side === 'BUY' ? '#089981' : '#f23645' }}>{t.side}</td>
                    <td className="py-1 text-right" style={{ color: t.pnl >= 0 ? '#089981' : '#f23645' }}>{t.pnl >= 0 ? '+' : ''}${t.pnl.toFixed(2)}</td>
                    <td className="py-1 text-right" style={{ color: '#78849a' }}>{t.r_multiple >= 0 ? '+' : ''}${t.r_multiple.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </aside>
  );
}
