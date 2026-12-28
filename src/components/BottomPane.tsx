import { useState, useEffect } from 'react';

interface BottomPaneProps {
  open: boolean;
  onToggle: () => void;
  tab: 'rsi' | 'positions' | 'history' | 'notes';
  onTabChange: (id: string) => void;
  theme: { panel: string; border: string; muted: string; text: string; accent: string; bull: string; bear: string };
  bars?: { time: number; open: number; high: number; low: number; close: number; volume: number }[];
  trades?: { id: string; symbol: string; side: string; entry: number; exit: number; lots: number; pnl: number; r_multiple: number; close_time_ms: number }[];
  onResetView?: () => void;
}

function computeRSI(prices: number[], period = 14): number {
  if (prices.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = prices.length - period; i < prices.length; i++) {
    const diff = prices[i] - prices[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export default function BottomPane({
  open,
  onToggle,
  tab,
  onTabChange,
  theme,
  bars,
  trades,
  onResetView,
}: BottomPaneProps) {
  const [clock, setClock] = useState<string>('--:--');

  useEffect(() => {
    const iv = setInterval(() => {
      const now = new Date();
      setClock(`${now.getUTCHours().toString().padStart(2, '0')}:${now.getUTCMinutes().toString().padStart(2, '0')}:${now.getUTCSeconds().toString().padStart(2, '0')}`);
    }, 1000);
    return () => clearInterval(iv);
  }, []);

  const rsiValue = bars ? computeRSI(bars.map(b => b.close)) : 50;
  const rsiColor = rsiValue > 70 ? theme.bear : rsiValue < 30 ? theme.bull : theme.muted;

  return (
    <div className="border-t shrink-0 flex flex-col" style={{ borderColor: theme.border, backgroundColor: theme.panel }}>
      <div className="h-[36px] flex items-center justify-between px-2 border-b" style={{ borderColor: theme.border }}>
        <div className="flex items-center gap-1 h-full">
          {[
            { id: 'rsi', label: 'RSI (14)' },
            { id: 'positions', label: 'Positions' },
            { id: 'history', label: 'History' },
            { id: 'notes', label: 'Notes' },
          ].map(t => {
            const active = tab === t.id && open;
            return (
              <button key={t.id} onClick={() => onTabChange(t.id)} className="px-3 h-full text-xs font-semibold border-b-2 cursor-pointer" style={{ borderColor: active ? theme.accent : 'transparent', color: active ? theme.text : theme.muted }}>
                {t.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <button onClick={onToggle} className="p-1 cursor-pointer" style={{ color: theme.muted }} title={open ? 'Collapse bottom pane' : 'Expand bottom pane'}>
            {open ? <span style={{ width: 10, height: 2, backgroundColor: theme.muted, borderRadius: 1 }} /> : <span style={{ width: 2, height: 10, backgroundColor: theme.muted, borderRadius: 1 }} />}
          </button>
        </div>
      </div>
      {open && (
        <div className="h-[135px] overflow-auto">
          {tab === 'rsi' && (
            <div className="w-full h-full relative p-2">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[10px] font-semibold" style={{ color: theme.text }}>RSI (14)</span>
                <span className="text-[10px] font-bold" style={{ color: rsiColor }}>{rsiValue.toFixed(1)}</span>
              </div>
              <div className="h-[60px] w-full relative bg-[#11151f] rounded">
                <div
                  className="h-full absolute bottom-0"
                  style={{ width: `${Math.min(rsiValue / 100, 1) * 100}%`, backgroundColor: rsiColor, opacity: 0.3 }}
                />
                <div className="absolute top-0 left-0 w-full h-full border-t border-[#1f2633]" />
                <div className="absolute top-0 left-1/2 w-[1px] h-full border-t border-[#1f2633]" />
                <div className="absolute top-0 left-[calc(50%-0.5px)] w-[1px] h-full border-t border-[#1f2633]" />
                <div className="absolute bottom-0 left-0 w-full border-b border-[#1f2633]" />
                <div className="absolute bottom-0 left-1/2 w-[1px] h-full border-b border-[#1f2633]" />
              </div>
              <div className="flex justify-between mt-1 text-[9px]" style={{ color: theme.muted }}>
                <span>0</span>
                <span>50</span>
                <span>100</span>
              </div>
            </div>
          )}
          {tab === 'positions' && (
            <div className="p-2">
              <label className="text-[10px] uppercase tracking-wider font-semibold mb-1 block" style={{ color: theme.muted }}>Open Positions</label>
              {trades && trades.length > 0 ? (
                <div className="max-h-[90px] overflow-y-auto">
                  <table className="w-full text-[10px] border-collapse">
                    <thead>
                      <tr className="text-left" style={{ color: theme.muted }}>
                        <th className="pb-1">Symbol</th>
                        <th className="pb-1 text-right">Side</th>
                        <th className="pb-1 text-right">P&L</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trades.slice(-5).map(t => (
                        <tr key={t.id} className="border-t" style={{ borderColor: theme.border }}>
                          <td className="py-1" style={{ color: theme.text }}>{t.symbol}</td>
                          <td className="py-1 text-right" style={{ color: t.side === 'BUY' ? theme.bull : theme.bear }}>{t.side}</td>
                          <td className="py-1 text-right" style={{ color: t.pnl >= 0 ? theme.bull : theme.bear }}>{t.pnl >= 0 ? '+' : ''}${t.pnl.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-[11px] text-muted text-center py-4">No open positions</div>
              )}
            </div>
          )}
          {tab === 'history' && (
            <div className="p-2">
              <label className="text-[10px] uppercase tracking-wider font-semibold mb-1 block" style={{ color: theme.muted }}>Order History</label>
              {trades && trades.length > 0 ? (
                <div className="max-h-[90px] overflow-y-auto">
                  <table className="w-full text-[10px] border-collapse">
                    <thead>
                      <tr className="text-left" style={{ color: theme.muted }}>
                        <th className="pb-1">Symbol</th>
                        <th className="pb-1 text-right">Side</th>
                        <th className="pb-1 text-right">P&L</th>
                        <th className="pb-1 text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trades.slice(-5).map(t => {
                        const time = new Date(t.close_time_ms).toISOString().substr(11, 8);
                        return (
                          <tr key={t.id} className="border-t" style={{ borderColor: theme.border }}>
                            <td className="py-1" style={{ color: theme.text }}>{t.symbol}</td>
                            <td className="py-1 text-right" style={{ color: t.side === 'BUY' ? theme.bull : theme.bear }}>{t.side}</td>
                            <td className="py-1 text-right" style={{ color: t.pnl >= 0 ? theme.bull : theme.bear }}>{t.pnl >= 0 ? '+' : ''}${t.pnl.toFixed(2)}</td>
                            <td className="py-1 text-right" style={{ color: theme.muted }}>{time}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-[11px] text-muted text-center py-4">No order history</div>
              )}
            </div>
          )}
          {tab === 'notes' && (
            <textarea defaultValue="London Session Plan:\n- Watching EUR/USD 1.0815 - 1.0828 bullish OB for continuation.\n- Avoid over-leveraging ahead of NY open volatility." className="w-full h-full p-3 text-sm bg-transparent outline-none resize-none leading-relaxed" style={{ color: theme.text }} placeholder="Write your session plan & trade journal notes here..." />
          )}
        </div>
      )}
      <div className="h-[26px] px-3 border-t flex items-center justify-between text-[11px] font-medium" style={{ borderColor: theme.border, color: theme.muted }}>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 inline-block" style={{ backgroundColor: theme.bull }} />
            <span className="font-semibold" style={{ color: theme.bull }}>LIVE FEED</span>
          </span>
          <span>London UTC: {clock}</span>
        </div>
        <div className="flex items-center gap-3">
          <button onClick={onResetView} className="flex items-center gap-1 cursor-pointer hover:opacity-80" style={{ color: theme.text }} title="Reset chart view">
            <span style={{ display: 'inline-block', width: 10, height: 10, border: `1px solid ${theme.muted}`, borderRadius: 2, transform: 'rotate(45deg)' }} />
            <span>Reset View</span>
          </button>
        </div>
      </div>
    </div>
  );
}
