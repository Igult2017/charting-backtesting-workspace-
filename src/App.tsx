import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import Chart, { ChartHandle } from './components/Chart';
import LeftRail from './components/LeftRail';
import BottomPane from './components/BottomPane';
import BacktestPanel from './components/BacktestPanel';
import { BacktestResult } from './lib/backtest';

const SYMBOLS = [
  { id: 'EURUSD', name: 'EUR/USD', category: 'FX', digits: 5, pip: 0.0001 },
  { id: 'GBPUSD', name: 'GBP/USD', category: 'FX', digits: 5, pip: 0.0001 },
  { id: 'XAUUSD', name: 'XAU/USD', category: 'METALS', digits: 2, pip: 0.1 },
  { id: 'NAS100', name: 'NAS100', category: 'INDEX', digits: 2, pip: 1.0 },
  { id: 'BTCUSD', name: 'BTC/USD', category: 'CRYPTO', digits: 2, pip: 1.0 },
];

const TIMEFRAMES = ['1m', '5m', '15m', '1H', '4H', '1D', '1W'];

const INDICATORS = [
  { id: 'ema', label: 'EMA' },
  { id: 'bollinger', label: 'Bollinger' },
  { id: 'macd', label: 'MACD' },
  { id: 'rsi', label: 'RSI' },
  { id: 'vwap', label: 'VWAP' },
  { id: 'supertrend', label: 'Supertrend' },
  { id: 'atr', label: 'ATR' },
  { id: 'stochastic', label: 'Stochastic' },
];

const SYMBOL_BASE_PRICES: Record<string, { bid: number; ask: number }> = {
  EURUSD: { bid: 1.08420, ask: 1.08432 },
  GBPUSD: { bid: 1.26840, ask: 1.26855 },
  XAUUSD: { bid: 2642.50, ask: 2642.82 },
  NAS100: { bid: 21480.25, ask: 21481.75 },
  BTCUSD: { bid: 96420.00, ask: 96438.00 },
};

export default function App() {
  const [themeMode, setThemeMode] = useState<'dark' | 'light'>('dark');
  const [activeSymbolId] = useState('EURUSD');
  const [activeTfId, setActiveTfId] = useState('15m');
  const [chartStyle, setChartStyle] = useState<'candles' | 'hollow' | 'line' | 'area'>('candles');
  const [rightSidebarOpen, setRightSidebarOpen] = useState(true);
  const [bottomPaneOpen, setBottomPaneOpen] = useState(true);
  const [bottomTab, setBottomTab] = useState<'rsi' | 'positions' | 'history' | 'notes'>('rsi');
  const [activeTool, setActiveTool] = useState('crosshair');
  const [magnetMode, setMagnetMode] = useState(false);
  const [useWs, setUseWs] = useState(false);
  const [backtestResult, setBacktestResult] = useState<BacktestResult | null>(null);
  const [activeIndicators, setActiveIndicators] = useState<string[]>([]);

  const chartRef = useRef<ChartHandle | null>(null);

  useEffect(() => {
    const link = document.createElement('link');
    link.id = 'jost-google-font';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Jost:wght@400;500;600;700&display=swap';
    document.head.appendChild(link);
    return () => {};
  }, []);

  const symbol = SYMBOLS.find(s => s.id === activeSymbolId) || SYMBOLS[0];
  const quote = SYMBOL_BASE_PRICES[activeSymbolId] || { bid: 0, ask: 0 };

  const theme = themeMode === 'dark'
    ? { bg: '#0b0e14', panel: '#11151f', panelAlt: '#151b28', border: '#1f2633', text: '#e2e8f0', muted: '#94a3b8', accent: '#2962ff', bull: '#089981', bear: '#f23645' }
    : { bg: '#ffffff', panel: '#f8fafc', panelAlt: '#f1f5f9', border: '#e2e8f0', text: '#0f172a', muted: '#64748b', accent: '#2962ff', bull: '#089981', bear: '#f23645' };

  const bars = useMemo(() => chartRef.current?.getBars() ?? [], [chartRef.current]);

  const handleBacktestResult = useCallback((result: BacktestResult) => {
    setBacktestResult(result);
  }, []);

  const handleIndicatorToggle = useCallback((id: string) => {
    setActiveIndicators(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  }, []);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col select-none" style={{ fontFamily: "'Jost', sans-serif", fontSize: '13px', backgroundColor: theme.bg, color: theme.text }}>
      <style>{`
        * { box-sizing: border-box; border-radius: 0px !important; box-shadow: none !important; }
        ::-webkit-scrollbar { width: 5px; height: 5px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: ${theme.border}; }
        input, select, textarea { color: ${theme.text}; background: ${theme.panelAlt}; border: 1px solid ${theme.border}; }
      `}</style>

      <header className="h-[48px] w-full flex items-center justify-between px-2 border-b shrink-0 z-30" style={{ backgroundColor: theme.panel, borderColor: theme.border }}>
        <div className="flex items-center gap-2 pr-3 pl-1 h-full border-r shrink-0" style={{ borderColor: theme.border }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <rect x="2" y="2" width="20" height="20" stroke={theme.accent} strokeWidth="2" />
            <rect x="6" y="10" width="3" height="8" fill={theme.bull} />
            <rect x="11" y="6" width="3" height="12" fill={theme.text} />
            <rect x="16" y="8" width="3" height="6" fill={theme.bear} />
          </svg>
          <span className="font-bold tracking-wider text-base whitespace-nowrap" style={{ color: theme.text }}>DTB CHART</span>
        </div>
        <div className="flex items-center h-full gap-1 shrink-0">
          {TIMEFRAMES.map(tf => (
            <button key={tf} onClick={() => setActiveTfId(tf as any)} className="px-2.5 h-[32px] text-xs font-semibold cursor-pointer" style={{ backgroundColor: tf === activeTfId ? theme.accent : 'transparent', color: tf === activeTfId ? '#ffffff' : theme.muted }}>
              {tf}
            </button>
          ))}
          <button onClick={() => setChartStyle('candles')} className="px-2.5 h-[32px] text-xs font-medium cursor-pointer" style={{ backgroundColor: chartStyle === 'candles' ? theme.panelAlt : 'transparent', color: chartStyle === 'candles' ? theme.text : theme.muted, border: chartStyle === 'candles' ? `1px solid ${theme.border}` : '1px solid transparent' }}>Candles</button>
          <button onClick={() => setChartStyle('line')} className="px-2.5 h-[32px] text-xs font-medium cursor-pointer" style={{ backgroundColor: chartStyle === 'line' ? theme.panelAlt : 'transparent', color: chartStyle === 'line' ? theme.text : theme.muted, border: chartStyle === 'line' ? `1px solid ${theme.border}` : '1px solid transparent' }}>Line</button>
          <button onClick={() => setUseWs(v => !v)} className="px-2.5 h-[32px] text-xs font-medium cursor-pointer" style={{ backgroundColor: useWs ? theme.accent : 'transparent', color: '#ffffff' }} title="WebSocket replay">WS</button>
          <button onClick={() => setThemeMode(m => m === 'dark' ? 'light' : 'dark')} className="p-1.5 cursor-pointer hover:opacity-80" style={{ color: theme.text }} title="Toggle theme">
            {themeMode === 'dark' ? <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" /></svg> : <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" /></svg>}
          </button>
          <button onClick={() => setRightSidebarOpen(o => !o)} className="p-1.5 cursor-pointer hover:opacity-80" style={{ color: rightSidebarOpen ? theme.accent : theme.muted }} title="Toggle Right Panel">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C18.832 18.477 17.248 18 15 18s-3.332-.477-4.5-1.253m0-13v13" /></svg>
          </button>
        </div>
        <div className="flex items-center h-full gap-1 shrink-0">
          {INDICATORS.map(ind => (
            <button key={ind.id} onClick={() => handleIndicatorToggle(ind.id)} className="px-2 h-[32px] text-xs font-medium cursor-pointer" style={{ backgroundColor: activeIndicators.includes(ind.id) ? theme.accent : 'transparent', color: activeIndicators.includes(ind.id) ? '#ffffff' : theme.muted, border: activeIndicators.includes(ind.id) ? `1px solid ${theme.accent}` : '1px solid transparent' }}>{ind.label}</button>
          ))}
          <button onClick={() => {}} title="Play/Pause" className="px-2 h-[32px] text-xs font-semibold border cursor-pointer" style={{ borderColor: theme.border, color: theme.muted, backgroundColor: theme.panelAlt }}>
            ▶
          </button>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden min-h-0">
        <LeftRail activeTool={activeTool} onToolSelect={setActiveTool} magnetMode={magnetMode} onMagnetToggle={() => setMagnetMode(m => !m)} onClearDrawings={() => {}} theme={theme} />

        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <div className="flex-1 relative min-h-[200px] overflow-hidden cursor-crosshair" style={{ backgroundColor: theme.bg }}>
            <Chart ref={chartRef} symbolId={activeSymbolId} tfId={activeTfId} chartStyle={chartStyle} useWs={useWs} themeMode={themeMode} activeIndicators={activeIndicators} />
          </div>

          <BottomPane open={bottomPaneOpen} onToggle={() => setBottomPaneOpen(o => !o)} tab={bottomTab} onTabChange={setBottomTab as any} theme={theme} />
        </main>

        {rightSidebarOpen && (
          <aside className="w-[320px] border-l flex flex-col shrink-0 overflow-hidden" style={{ backgroundColor: theme.panel, borderColor: theme.border }}>
            <div className="h-[36px] grid grid-cols-3 border-b shrink-0" style={{ borderColor: theme.border }}>
              {['Watchlist', 'Objects', 'Alerts'].map((label, i) => (
                <button key={label} className="text-xs font-semibold border-b-2 cursor-pointer" style={{ borderColor: i === 0 ? theme.accent : 'transparent', color: i === 0 ? theme.text : theme.muted }}>{label}</button>
              ))}
            </div>
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <BacktestPanel symbol={activeSymbolId} bars={bars} pip={symbol.pip} bid={quote.bid} ask={quote.ask} onResult={handleBacktestResult} theme={theme} />
            </div>
          </aside>
        )}
      </div>

      {backtestResult && (
        <div className="fixed bottom-4 right-4 w-[360px] p-3 rounded-none shadow-none z-50" style={{ backgroundColor: theme.panel, border: `1px solid ${theme.border}`, color: theme.text }}>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold" style={{ color: theme.accent }}>Backtest Results</span>
            <button onClick={() => setBacktestResult(null)} className="p-1 hover:opacity-80" style={{ color: theme.muted }}>✕</button>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs mb-2">
            <div>
              <div className="text-[10px]" style={{ color: theme.muted }}>Net P&L</div>
              <div className="font-semibold" style={{ color: backtestResult.totalPnl >= 0 ? theme.bull : theme.bear }}>
                ${backtestResult.totalPnl.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-[10px]" style={{ color: theme.muted }}>Max DD%</div>
              <div className="font-semibold" style={{ color: theme.bear }}>{backtestResult.maxDrawdownPct.toFixed(2)}%</div>
            </div>
            <div>
              <div className="text-[10px]" style={{ color: theme.muted }}>Win Rate</div>
              <div className="font-semibold" style={{ color: theme.text }}>{backtestResult.winRate.toFixed(1)}%</div>
            </div>
            <div>
              <div className="text-[10px]" style={{ color: theme.muted }}>Trades</div>
              <div className="font-semibold" style={{ color: theme.text }}>{backtestResult.totalTrades}</div>
            </div>
          </div>
          <div className="h-[200px] relative overflow-hidden">
            <canvas className="w-full h-full block" />
          </div>
          <div className="text-[9px] mt-1" style={{ color: theme.muted }}>
            Equity curve canvas (render below)
          </div>
        </div>
      )}
    </div>
  );
}
