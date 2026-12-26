import { useState, useEffect, useRef, useCallback } from 'react';
import Chart, { ChartHandle } from './components/Chart';
import LeftRail from './components/LeftRail';
import BottomPane from './components/BottomPane';

const SYMBOLS = [
  { id: 'EURUSD', name: 'EUR/USD', category: 'FX' },
  { id: 'GBPUSD', name: 'GBP/USD', category: 'FX' },
  { id: 'XAUUSD', name: 'XAU/USD', category: 'METALS' },
  { id: 'NAS100', name: 'NAS100', category: 'INDEX' },
  { id: 'BTCUSD', name: 'BTC/USD', category: 'CRYPTO' },
];

const TIMEFRAMES = ['1m', '5m', '15m', '1H', '4H', '1D', '1W'];

export default function App() {
  const [themeMode, setThemeMode] = useState<'dark' | 'light'>('dark');
  const [activeSymbolId, setActiveSymbolId] = useState('EURUSD');
  const [activeTfId, setActiveTfId] = useState('15m');
  const [chartStyle, setChartStyle] = useState<'candles' | 'hollow' | 'line' | 'area'>('candles');
  const [rightSidebarOpen, setRightSidebarOpen] = useState(true);
  const [bottomPaneOpen, setBottomPaneOpen] = useState(true);
  const [bottomTab, setBottomTab] = useState<'rsi' | 'positions' | 'history' | 'notes'>('rsi');
  const [activeTool, setActiveTool] = useState('crosshair');
  const [magnetMode, setMagnetMode] = useState(false);
  const [useWs, setUseWs] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);

  const chartRef = useRef<ChartHandle | null>(null);

  useEffect(() => {
    const link = document.createElement('link');
    link.id = 'jost-google-font';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Jost:wght@400;500;600;700&display=swap';
    document.head.appendChild(link);
    return () => {};
  }, []);

  const t = themeMode === 'dark'
    ? { bg: '#0b0e14', panel: '#11151f', panelAlt: '#151b28', border: '#1f2633', text: '#e2e8f0', muted: '#78849a', accent: '#2962ff', bull: '#089981', bear: '#f23645' }
    : { bg: '#f8fafc', panel: '#ffffff', panelAlt: '#f1f5f9', border: '#e2e8f0', text: '#0f172a', muted: '#64748b', accent: '#2962ff', bull: '#089981', bear: '#f23645' };

  const watchlistRows = SYMBOLS.map(s => ({
    id: s.id,
    name: s.name,
    category: s.category,
    bid: s.id === 'EURUSD' ? 1.08420 : s.id === 'GBPUSD' ? 1.26840 : s.id === 'XAUUSD' ? 2642.50 : s.id === 'NAS100' ? 21480.25 : 96420.00,
    ask: s.id === 'EURUSD' ? 1.08432 : s.id === 'GBPUSD' ? 1.26855 : s.id === 'XAUUSD' ? 2642.82 : s.id === 'NAS100' ? 21481.75 : 96438.00,
    chgPct: 0,
    active: s.id === activeSymbolId,
    onClick: () => setActiveSymbolId(s.id),
  }));

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      chartRef.current?.pause();
      setIsPlaying(false);
    } else {
      chartRef.current?.play(10);
      setIsPlaying(true);
    }
  }, [isPlaying]);

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.code === 'Space') {
      e.preventDefault();
      togglePlay();
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      chartRef.current?.stepBar();
    }
  }, [togglePlay]);

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col select-none" style={{ fontFamily: "'Jost', sans-serif", backgroundColor: t.bg, color: t.text }}>
      <style>{`
        .dtb-tabular { font-variant-numeric: tabular-nums; }
        * { box-sizing: border-box; border-radius: 0px !important; box-shadow: none !important; }
        ::-webkit-scrollbar { width: 5px; height: 5px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: ${t.border}; }
      `}</style>

      <header className="h-[44px] w-full flex items-center justify-between px-2 border-b shrink-0 z-30" style={{ backgroundColor: t.panel, borderColor: t.border }}>
        <div className="flex items-center gap-2 pr-3 pl-1 h-full border-r shrink-0" style={{ borderColor: t.border }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <rect x="2" y="2" width="20" height="20" stroke={t.accent} strokeWidth="2" />
            <rect x="6" y="10" width="3" height="8" fill={t.bull} />
            <rect x="11" y="6" width="3" height="12" fill={t.text} />
            <rect x="16" y="8" width="3" height="6" fill={t.bear} />
          </svg>
          <span className="font-bold tracking-wider text-sm whitespace-nowrap">DTB CHART</span>
        </div>
        <div className="flex items-center h-full gap-1 shrink-0">
          {TIMEFRAMES.map(tf => (
            <button key={tf} onClick={() => setActiveTfId(tf as any)} className="px-2 h-[28px] text-[11px] font-semibold cursor-pointer" style={{ backgroundColor: tf === activeTfId ? t.accent : 'transparent', color: tf === activeTfId ? '#ffffff' : t.muted }}>
              {tf}
            </button>
          ))}
          <button onClick={() => setChartStyle('candles')} className="px-2 h-[28px] text-[11px] font-medium cursor-pointer" style={{ backgroundColor: chartStyle === 'candles' ? t.panelAlt : 'transparent', color: chartStyle === 'candles' ? t.text : t.muted, border: chartStyle === 'candles' ? `1px solid ${t.border}` : '1px solid transparent' }}>Candles</button>
          <button onClick={() => setChartStyle('line')} className="px-2 h-[28px] text-[11px] font-medium cursor-pointer" style={{ backgroundColor: chartStyle === 'line' ? t.panelAlt : 'transparent', color: chartStyle === 'line' ? t.text : t.muted, border: chartStyle === 'line' ? `1px solid ${t.border}` : '1px solid transparent' }}>Line</button>
          <button onClick={() => setUseWs(v => !v)} className="px-2 h-[28px] text-[11px] font-medium cursor-pointer" style={{ backgroundColor: useWs ? t.accent : 'transparent', color: '#ffffff' }} title="WebSocket replay">
            WS
          </button>
          <button onClick={() => setThemeMode(m => m === 'dark' ? 'light' : 'dark')} className="p-1.5 cursor-pointer hover:opacity-80" style={{ color: t.text }} title="Toggle theme">
            {themeMode === 'dark' ? <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" /></svg> : <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" /></svg>}
          </button>
          <button onClick={() => setRightSidebarOpen(o => !o)} className="p-1.5 cursor-pointer hover:opacity-80" style={{ color: rightSidebarOpen ? t.accent : t.muted }} title="Toggle Right Panel">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C18.832 18.477 17.248 18 15 18s-3.332-.477-4.5-1.253m0-13v13" /></svg>
          </button>
        </div>
        <div className="flex items-center h-full gap-1 shrink-0">
          <button onClick={togglePlay} title={isPlaying ? 'Pause' : 'Play'} className="flex items-center gap-1.5 px-2 h-[28px] text-[11px] font-semibold border cursor-pointer" style={{ borderColor: t.border, color: isPlaying ? t.bull : t.muted, backgroundColor: t.panelAlt }}>
            {isPlaying ? '||' : '▶'}
            <span className="hidden sm:inline">{isPlaying ? 'LIVE' : 'PAUSED'}</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden min-h-0">
        <LeftRail activeTool={activeTool} onToolSelect={setActiveTool} magnetMode={magnetMode} onMagnetToggle={() => setMagnetMode(m => !m)} onClearDrawings={() => {}} />

        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <div className="flex-1 relative min-h-[200px] overflow-hidden cursor-crosshair" style={{ backgroundColor: t.bg }}>
            <Chart ref={chartRef} symbolId={activeSymbolId} tfId={activeTfId} chartStyle={chartStyle} useWs={useWs} />
          </div>

          <BottomPane open={bottomPaneOpen} onToggle={() => setBottomPaneOpen(o => !o)} tab={bottomTab} onTabChange={setBottomTab as any} />
        </main>

        {rightSidebarOpen && (
          <aside className="w-[280px] border-l flex flex-col shrink-0 overflow-hidden" style={{ backgroundColor: t.panel, borderColor: t.border }}>
            <div className="h-[34px] grid grid-cols-3 border-b shrink-0" style={{ borderColor: t.border }}>
              {['Watchlist', 'Objects', 'Alerts'].map((label, i) => (
                <button key={label} className="text-[11px] font-semibold border-b-2 cursor-pointer" style={{ borderColor: i === 0 ? t.accent : 'transparent', color: i === 0 ? t.text : t.muted }}>{label}</button>
              ))}
            </div>
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <div className="grid grid-cols-4 px-2.5 py-1.5 text-[10px] font-semibold border-b" style={{ borderColor: t.border, color: t.muted }}>
                <span>Symbol</span><span className="text-right">Bid</span><span className="text-right">Ask</span><span className="text-right">Chg %</span>
              </div>
              <div className="flex-1 overflow-y-auto">
                {watchlistRows.map(row => (
                  <div key={row.id} onClick={row.onClick} className="grid grid-cols-4 items-center px-2.5 py-2 text-[11px] border-b cursor-pointer" style={{ borderBottomColor: t.border, backgroundColor: row.active ? t.panelAlt : 'transparent', borderLeftWidth: '2px', borderLeftStyle: 'solid', borderLeftColor: row.active ? t.accent : 'transparent' }}>
                    <div className="font-semibold truncate" style={{ color: t.text }}>{row.name}</div>
                    <div className="text-right font-medium" style={{ color: t.text }}>{row.bid.toFixed(5)}</div>
                    <div className="text-right" style={{ color: t.muted }}>{row.ask.toFixed(5)}</div>
                    <div className="text-right font-semibold" style={{ color: t.bull }}>{row.chgPct >= 0 ? '+' : ''}{row.chgPct.toFixed(2)}%</div>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
