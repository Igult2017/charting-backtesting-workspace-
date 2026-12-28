import { useState } from 'react';
import { Play, Square } from 'lucide-react';
import { runBacktest, BacktestResult, StrategyParams } from '../lib/backtest';

interface BacktestPanelProps {
  symbol: string;
  bars: { time: number; open: number; high: number; low: number; close: number; volume: number }[];
  pip: number;
  bid: number;
  ask: number;
  slippage: number;
  commissionPerLot: number;
  setSlippage: (v: number) => void;
  setCommissionPerLot: (v: number) => void;
  tf: string;
  onResult: (result: BacktestResult) => void;
  theme: { panel: string; panelAlt: string; border: string; muted: string; text: string; accent: string; bull: string; bear: string };
}

export default function BacktestPanel({
  symbol,
  bars,
  pip,
  bid,
  ask,
  slippage,
  commissionPerLot,
  setSlippage,
  setCommissionPerLot,
  tf,
  onResult,
  theme,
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

        const res = runBacktest(bts, symbol, tf, params, bid, ask, slippage, commissionPerLot);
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
    <aside className="w-[320px] border-l flex flex-col shrink-0 overflow-hidden" style={{ backgroundColor: theme.panel, borderColor: theme.border }}>
      <div className="h-[36px] border-b shrink-0 flex items-center justify-between px-2" style={{ borderColor: theme.border }}>
        <span className="text-xs font-bold" style={{ color: theme.text }}>Backtest</span>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {error && (
          <div className="p-2 text-[11px] text-red-400 bg-red-400/10 border border-red-400/20">
            {error}
          </div>
        )}

        <div className="space-y-2">
          <label className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: theme.muted }}>Strategy</label>
          <select className="w-full px-2 py-1.5 text-xs border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
            <option>EMA Crossover</option>
          </select>
        </div>

        <div className="space-y-2">
          <label className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: theme.muted }}>Parameters</label>
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label className="text-[10px]" style={{ color: theme.muted }}>Fast EMA</label>
              <input type="number" value={params.fastPeriod} onChange={e => setParams({ ...params, fastPeriod: parseInt(e.target.value) || 20 })} className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[10px]" style={{ color: theme.muted }}>Slow EMA</label>
              <input type="number" value={params.slowPeriod} onChange={e => setParams({ ...params, slowPeriod: parseInt(e.target.value) || 50 })} className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[10px]" style={{ color: theme.muted }}>Lots</label>
              <input type="number" step="0.1" value={params.lots} onChange={e => setParams({ ...params, lots: parseFloat(e.target.value) || 1 })} className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[10px]" style={{ color: theme.muted }}>SL Pips</label>
              <input type="number" value={params.stopLossPips ?? 0} onChange={e => setParams({ ...params, stopLossPips: parseInt(e.target.value) || null })} className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[10px]" style={{ color: theme.muted }}>TP Pips</label>
              <input type="number" value={params.takeProfitPips ?? 0} onChange={e => setParams({ ...params, takeProfitPips: parseInt(e.target.value) || null })} className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: theme.muted }}>Costs</label>
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label className="text-[10px]" style={{ color: theme.muted }}>Slippage</label>
              <input type="number" step="0.0001" value={slippage} onChange={e => setSlippage(parseFloat(e.target.value))} className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[10px]" style={{ color: theme.muted }}>Comm/Lot</label>
              <input type="number" step="0.1" value={commissionPerLot} onChange={e => setCommissionPerLot(parseFloat(e.target.value))} className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
            </div>
          </div>
        </div>

        <div className="mt-4">
          <button onClick={runBacktestClicked} disabled={isRunning} className="w-full py-2 text-xs font-bold border cursor-pointer hover:opacity-90 disabled:opacity-50" style={{ backgroundColor: isRunning ? theme.border : theme.accent, color: '#fff', borderColor: theme.border }}>
            {isRunning ? <Square size={14} /> : <Play size={14} />} Run Backtest
          </button>
        </div>

        {result && (
          <div className="mt-4 border-t pt-3 space-y-2">
            <label className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: theme.muted }}>Results</label>
            <div className="grid grid-cols-2 gap-1 text-xs">
              <div>
                <div className="text-[10px]" style={{ color: theme.muted }}>Total P&L</div>
                <div className="font-semibold" style={{ color: result.totalPnl >= 0 ? theme.bull : theme.bear }}>
                  ${result.totalPnl.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-[10px]" style={{ color: theme.muted }}>Max DD%</div>
                <div className="font-semibold" style={{ color: theme.bear }}>{result.maxDrawdownPct.toFixed(2)}%</div>
              </div>
              <div>
                <div className="text-[10px]" style={{ color: theme.muted }}>Win Rate</div>
                <div className="font-semibold" style={{ color: theme.text }}>{result.winRate.toFixed(1)}%</div>
              </div>
              <div>
                <div className="text-[10px]" style={{ color: theme.muted }}>Profit Factor</div>
                <div className="font-semibold" style={{ color: theme.text }}>{result.profitFactor.toFixed(2)}</div>
              </div>
              <div>
                <div className="text-[10px]" style={{ color: theme.muted }}>Trades</div>
                <div className="font-semibold" style={{ color: theme.text }}>{result.totalTrades}</div>
              </div>
              <div>
                <div className="text-[10px]" style={{ color: theme.muted }}>Expectancy R</div>
                <div className="font-semibold" style={{ color: theme.text }}>{result.expectancyR.toFixed(2)}</div>
              </div>
            </div>
            <div className="text-[10px] mt-1" style={{ color: theme.muted }}>
              {result.metadata.symbol} {result.metadata.timeframe} • {result.metadata.barsCount} bars
            </div>
          </div>
        )}
      </div>

      {result && (
        <div className="border-t p-3 shrink-0" style={{ borderColor: theme.border, backgroundColor: theme.panelAlt }}>
          <label className="text-[11px] uppercase tracking-wider font-semibold mb-2 block" style={{ color: theme.muted }}>Recent Trades</label>
          <div className="max-h-48 overflow-y-auto">
            <table className="w-full text-[10px] border-collapse">
              <thead>
                <tr className="text-left" style={{ color: theme.muted }}>
                  <th className="pb-1">Side</th>
                  <th className="pb-1 text-right">P&L</th>
                  <th className="pb-1 text-right">R</th>
                </tr>
              </thead>
              <tbody>
                {result.trades.slice(-10).map(t => (
                  <tr key={t.id} className="border-t" style={{ borderColor: theme.border }}>
                    <td className="py-1" style={{ color: t.side === 'BUY' ? theme.bull : theme.bear }}>{t.side}</td>
                    <td className="py-1 text-right" style={{ color: t.pnl >= 0 ? theme.bull : theme.bear }}>{t.pnl >= 0 ? '+' : ''}${t.pnl.toFixed(2)}</td>
                    <td className="py-1 text-right" style={{ color: theme.muted }}>{t.r_multiple >= 0 ? '+' : ''}${t.r_multiple.toFixed(2)}</td>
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
