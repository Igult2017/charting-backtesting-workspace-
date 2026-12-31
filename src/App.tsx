import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { VelaChart } from './components/VelaChart';
import LeftRail from './components/LeftRail';
import EquityCurve from './components/EquityCurve';
import { BacktestResult, runBacktest } from './lib/backtest';
import { validateDataset, makeSyntheticBar, CanonicalBar } from './lib/dataQuality';
import { parseTicksCsv, parseTicksJson, syntheticTicks } from './lib/orderflow/ticks';
import type { OrderFlowTick } from './lib/orderflow/types';
import { findSymbolOrDefault } from './data/symbols';
import {
  importBars,
  exportBars,
  importTicks,
  exportTicks,
  importResult,
  exportResult,
  importWorkspace,
  exportWorkspace,
  isIndexedDbAvailable as checkIdbAvailable,
} from './lib/persistence';
import type { Candle } from './components/Chart';
import type { EquityPoint } from './lib/backtest';

interface BarData {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const SYMBOLS = [
  { id: 'EURUSD', name: 'EUR/USD', category: 'FX', digits: 5, pip: 0.0001 },
  { id: 'GBPUSD', name: 'GBP/USD', category: 'FX', digits: 5, pip: 0.0001 },
  { id: 'XAUUSD', name: 'XAU/USD', category: 'METALS', digits: 2, pip: 0.1 },
  { id: 'NAS100', name: 'NAS100', category: 'INDEX', digits: 2, pip: 1.0 },
  { id: 'BTCUSD', name: 'BTC/USD', category: 'CRYPTO', digits: 2, pip: 1.0 },
  { id: 'AUDUSD', name: 'AUD/USD', category: 'FX', digits: 5, pip: 0.0001 },
  { id: 'GBPJPY', name: 'GBP/JPY', category: 'FX', digits: 3, pip: 0.01 },
  { id: 'SPX500', name: 'SPX500', category: 'INDEX', digits: 2, pip: 0.5 },
];

const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1H', '2H', '3H', '4H', '1D', '1W'];

const SYMBOL_BASE_PRICES: Record<string, { bid: number; ask: number }> = {
  EURUSD: { bid: 1.08420, ask: 1.08432 },
  GBPUSD: { bid: 1.26840, ask: 1.26855 },
  XAUUSD: { bid: 2642.50, ask: 2642.82 },
  NAS100: { bid: 21480.25, ask: 21481.75 },
  BTCUSD: { bid: 96420.00, ask: 96438.00 },
  AUDUSD: { bid: 0.65420, ask: 0.65432 },
  GBPJPY: { bid: 194.280, ask: 194.320 },
  SPX500: { bid: 5984.50, ask: 5985.00 },
};

export default function App() {
  const [themeMode, setThemeMode] = useState<'dark' | 'light'>('dark');
  const [activeSymbolId, setActiveSymbolId] = useState('EURUSD');
  const [activeTfId, setActiveTfId] = useState('15m');
  const [chartStyle, _setChartStyle] = useState<'candles' | 'hollow' | 'line' | 'area'>('candles');
  const [rightSidebarOpen, setRightSidebarOpen] = useState(true);
  const [bottomPaneOpen, setBottomPaneOpen] = useState(true);
  const [bottomTab, _setBottomTab] = useState<'rsi' | 'positions' | 'history' | 'notes'>('rsi');
  const [sidebarTab, setSidebarTab] = useState<'watchlist' | 'objects' | 'alerts'>('watchlist');
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [magnetMode, setMagnetMode] = useState(false);
  const [backtestResult, setBacktestResult] = useState<BacktestResult | null>(null);
  const [activeIndicators, setActiveIndicators] = useState<string[]>([]);

  // Replay / backtest state
  const [replayStartTime, setReplayStartTime] = useState<{ year: number; month: number; day: number; hour: number; minute: number } | null>(null);
  const [isReplaying, setIsReplaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState(500);
  const [slippage, setSlippage] = useState(0.0001);
  const [commissionPerLot, setCommissionPerLot] = useState(0.0);

  // Data source state
  const [importedBars, setImportedBars] = useState<Candle[] | null>(null);
  const [dataSource, setDataSource] = useState<'synthetic' | 'csv'>('synthetic');
  const [csvError, setCsvError] = useState<string | null>(null);
  const [ticks, setTicks] = useState<OrderFlowTick[]>([]);
  const [tickError, setTickError] = useState<string | null>(null);
  const [replayProgress, setReplayProgress] = useState({ current: 0, total: 0 });
  const [isIdbAvailable, setIsIdbAvailable] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const tickFileInputRef = useRef<HTMLInputElement>(null);
  const velaChartRef = useRef<any>(null);

  // Compute start epoch from date picker
  const startEpochMs = useMemo(() => {
    if (!replayStartTime) return null;
    const { year, month, day, hour, minute } = replayStartTime;
    return Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  }, [replayStartTime]);

  // Use imported bars when dataSource is 'csv', otherwise chart-generated bars
  const activeBars = useMemo(() => {
    if (dataSource === 'csv' && importedBars) {
      return importedBars.map(b => ({
        time: b.time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      }));
    }
    return velaChartRef.current?.getBars?.() ?? [];
  }, [velaChartRef, dataSource, importedBars, activeSymbolId, activeTfId, startEpochMs]);

  useEffect(() => {
    async function initPersistence() {
      const available = checkIdbAvailable();
      setIsIdbAvailable(available);
      if (!available) return;

      try {
        const [savedWs, importedBars, ticks, result] = await Promise.all([
          importWorkspace(),
          importBars(),
          importTicks(),
          importResult(),
        ]);

        if (savedWs) {
          setThemeMode(savedWs.themeMode);
          setActiveSymbolId(savedWs.activeSymbolId);
          setActiveTfId(savedWs.activeTfId);
          setActiveIndicators(savedWs.activeIndicators);
          setMagnetMode(savedWs.magnetMode);
          setSlippage(savedWs.slippage);
          setCommissionPerLot(savedWs.commissionPerLot);
          setReplayStartTime(savedWs.replayStartTime);
          setReplaySpeed(savedWs.replaySpeed);
          setSidebarTab(savedWs.sidebarTab);
          setRightSidebarOpen(savedWs.rightSidebarOpen);
          setBottomPaneOpen(savedWs.bottomPaneOpen);
        }
        if (importedBars) {
          setImportedBars(importedBars);
          setDataSource('csv');
        }
        if (ticks) setTicks(ticks);
        if (result) setBacktestResult(result);
      } catch (e) {
        console.warn('Failed to load persisted state:', e);
      }
    }
    initPersistence();
  }, []);

  // Persist state whenever it changes
  useEffect(() => {
    async function persist() {
      if (!isIdbAvailable) return;
      try {
        await exportWorkspace({
          themeMode,
          activeSymbolId,
          activeTfId,
          activeIndicators,
          magnetMode,
          slippage,
          commissionPerLot,
          replayStartTime,
          replaySpeed,
          sidebarTab,
          rightSidebarOpen,
          bottomPaneOpen,
          chartStyle,
          bottomTab,
        });
      } catch (e) {
        console.warn('Failed to persist workspace:', e);
      }
    }
    persist();
  }, [themeMode, activeSymbolId, activeTfId, activeIndicators, magnetMode, slippage, commissionPerLot, replayStartTime, replaySpeed, sidebarTab, rightSidebarOpen, bottomPaneOpen, isIdbAvailable]);

  // Persist imported bars
  useEffect(() => {
    async function persist() {
      if (!isIdbAvailable || !importedBars) return;
      try {
        await exportBars(importedBars);
      } catch (e) {
        console.warn('Failed to persist bars:', e);
      }
    }
    persist();
  }, [importedBars, isIdbAvailable]);

  // Persist ticks
  useEffect(() => {
    async function persist() {
      if (!isIdbAvailable || ticks.length === 0) return;
      try {
        await exportTicks(ticks);
      } catch (e) {
        console.warn('Failed to persist ticks:', e);
      }
    }
    persist();
  }, [ticks, isIdbAvailable]);

  // Persist backtest result
  useEffect(() => {
    async function persist() {
      if (!isIdbAvailable || !backtestResult) return;
      try {
        await exportResult(backtestResult);
      } catch (e) {
        console.warn('Failed to persist result:', e);
      }
    }
    persist();
  }, [backtestResult, isIdbAvailable]);

  const symbol = SYMBOLS.find(s => s.id === activeSymbolId) || SYMBOLS[0];
  const quote = SYMBOL_BASE_PRICES[activeSymbolId] || { bid: 0, ask: 0 };

  const theme = themeMode === 'dark'
    ? { bg: '#0b0e14', panel: '#11151f', panelAlt: '#151b28', border: '#1f2633', text: '#e2e8f0', muted: '#94a3b8', accent: '#2962ff', bull: '#089981', bear: '#f23645' }
    : { bg: '#ffffff', panel: '#f8fafc', panelAlt: '#f1f5f9', border: '#e2e8f0', text: '#0f172a', muted: '#64748b', accent: '#2962ff', bull: '#089981', bear: '#f23645' };

  const handleIndicatorToggle = useCallback((id: string) => {
    setActiveIndicators(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  }, []);

  const handleSymbolChange = useCallback((id: string) => {
    setActiveSymbolId(id);
    setBacktestResult(null);
    setTicks([]);
    setTickError(null);
  }, []);

  const handleTfChange = useCallback((id: string) => {
    setActiveTfId(id);
    setBacktestResult(null);
  }, []);

  const handleCsvImport = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result;
      if (typeof text !== 'string') return;

      const lines = text.split('\n');
      if (lines.length < 2) {
        setCsvError('CSV file is empty or missing header');
        return;
      }

      const header = lines[0].split(',').map(h => h.trim().toLowerCase());
      const timeIdx = header.indexOf('time_ms');
      const openIdx = header.indexOf('open');
      const highIdx = header.indexOf('high');
      const lowIdx = header.indexOf('low');
      const closeIdx = header.indexOf('close');
      const volIdx = header.indexOf('volume');

      if (timeIdx < 0 || openIdx < 0 || highIdx < 0 || lowIdx < 0 || closeIdx < 0 || volIdx < 0) {
        setCsvError('CSV must have columns: time_ms,open,high,low,close,volume');
        return;
      }

      const parsedBars: Candle[] = [];
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        const parts = line.split(',');
        if (parts.length < 6) continue;
        try {
          parsedBars.push({
            time: parseInt(parts[timeIdx]),
            open: parseFloat(parts[openIdx]),
            high: parseFloat(parts[highIdx]),
            low: parseFloat(parts[lowIdx]),
            close: parseFloat(parts[closeIdx]),
            volume: parseFloat(parts[volIdx]),
          });
        } catch {
          // Skip malformed lines
        }
      }

      if (parsedBars.length === 0) {
        setCsvError('No valid bars found in CSV');
        return;
      }

      parsedBars.sort((a, b) => a.time - b.time);

      const canonicalBars: CanonicalBar[] = parsedBars.map(b => makeSyntheticBar({
        time_ms: b.time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      }, activeSymbolId, 'fx', 'FX', b.time));
      validateDataset(canonicalBars, 'fx', activeTfId);

      setImportedBars(parsedBars);
      setDataSource('csv');
      setBacktestResult(null);
    };
    reader.readAsText(file);
  }, [activeSymbolId, activeTfId]);

  const loadDemoTicks = useCallback(() => {
    const demoSymbol = findSymbolOrDefault(activeSymbolId);
    setTicks(syntheticTicks(demoSymbol, { count: 1200, seed: 12345 }));
    setTickError(null);
  }, [activeSymbolId]);

  const handleOrderFlowImport = useCallback((file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result;
      if (typeof text !== 'string') return;

      try {
        const isJson = /\.json$/i.test(file.name);
        const result = isJson
          ? parseTicksJson(JSON.parse(text), activeSymbolId)
          : parseTicksCsv(text, activeSymbolId);
        setTicks(result.ticks);
        const messages = [...result.errors, ...result.warnings];
        setTickError(messages.length > 0 ? messages.slice(0, 4).join(' | ') : null);
      } catch {
        setTickError('Order-flow file is not valid CSV or JSON');
      }
    };
    reader.onerror = () => setTickError('Could not read order-flow file');
    reader.readAsText(file);
  }, [activeSymbolId]);

  const handleTickFile = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) handleOrderFlowImport(file);
    event.target.value = '';
  }, [handleOrderFlowImport]);

  const setCurrentReplayBar = useCallback((idx: number) => {
    setReplayProgress({ current: idx, total: activeBars.length });
  }, [activeBars.length]);

  const startReplay = useCallback(() => {
    if (!startEpochMs) return;
    const currentBars = activeBars;
    if (currentBars.length === 0) return;

    const params = {
      fastPeriod: 20,
      slowPeriod: 50,
      lots: 1.0,
      stopLossPips: 20,
      takeProfitPips: 40,
      pipSize: symbol.pip,
    };

    const bts = currentBars.map((b: BarData) => ({
      time_ms: b.time,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume,
    }));

    try {
      const result = runBacktest(bts, activeSymbolId, activeTfId, params, quote.bid, quote.ask, slippage, commissionPerLot);
      setBacktestResult(result);
    } catch (e) {
      console.error('Backtest error:', e);
    }

    setReplayProgress({ current: 0, total: currentBars.length });
    setCurrentReplayBar(0);
    setIsReplaying(true);
  }, [startEpochMs, activeSymbolId, activeTfId, symbol.pip, quote.bid, quote.ask, replaySpeed, activeBars, slippage, commissionPerLot, setCurrentReplayBar]);

  const stopReplay = useCallback(() => {
    setIsReplaying(false);
    setReplayProgress({ current: 0, total: 0 });
  }, []);

  const pauseReplay = useCallback(() => {
    setIsReplaying(false);
  }, []);

  const stepReplay = useCallback(() => {
    // Vela handles step internally
  }, []);

  const currentYear = new Date().getUTCFullYear();
  const yearOptions = Array.from({ length: 10 }, (_, i) => currentYear - i);
  const monthOptions = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const dayOptions = Array.from({ length: 31 }, (_, i) => i + 1);
  const hourOptions = Array.from({ length: 24 }, (_, i) => i);
  const minuteOptions = Array.from({ length: 60 }, (_, i) => i);

  const replayState = {
    isPlaying: isReplaying,
    currentIndex: replayProgress.current,
    speed: replaySpeed,
  };

  const handleReplayAction = useCallback((action: 'play' | 'pause' | 'step' | 'stop', _index?: number) => {
    switch (action) {
      case 'play':
        setIsReplaying(true);
        break;
      case 'pause':
        setIsReplaying(false);
        break;
      case 'step':
        // Handle step
        break;
      case 'stop':
        setIsReplaying(false);
        setReplayProgress({ current: 0, total: 0 });
        break;
    }
  }, []);

  const equityData = backtestResult?.equityCurve?.map((point: EquityPoint) => ({ time: point.time_ms, equity: point.equity, drawdown: point.drawdown_pct })) ?? [];

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col select-none" style={{ fontFamily: 'system-ui, sans-serif', fontSize: '13px', backgroundColor: theme.bg, color: theme.text }}>
      <style>{`
        * { box-sizing: border-box; border-radius: 0px !important; box-shadow: none !important; }
        ::-webkit-scrollbar { width: 5px; height: 5px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: ${theme.border}; }
        input, select, textarea { color: ${theme.text}; background: ${theme.panelAlt}; border: 1px solid ${theme.border}; }
      `}</style>

      {/* Top toolbar */}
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

        {/* Center: instrument + timeframe + chart style + date picker */}
        <div className="flex items-center h-full gap-1 shrink-0 flex-1 justify-center max-w-[900px]">
          {/* Instrument search */}
          <div className="flex items-center gap-2 px-2.5 h-[32px] border rounded-none" style={{ borderColor: theme.border, backgroundColor: theme.panelAlt }}>
            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" style={{ color: theme.muted }}>
              <circle cx="11" cy="11" r="8" /><path d="m21 21l-4.35-4.35" />
            </svg>
            <select value={activeSymbolId} onChange={e => handleSymbolChange(e.target.value)} className="bg-transparent border-none text-xs font-semibold cursor-pointer outline-none" style={{ color: theme.text }}>
              {SYMBOLS.map(s => (
                <option key={s.id} value={s.id}>{s.name} ({s.category})</option>
              ))}
            </select>
          </div>

          <div className="w-px h-5 bg-[#1f2633] mx-2" />

          {/* Timeframes */}
          <span className="text-[10px] font-semibold tracking-wider uppercase" style={{ color: theme.muted }}>TF</span>
          {TIMEFRAMES.map(tf => (
            <button key={tf} onClick={() => handleTfChange(tf)} className="px-2 h-[28px] text-[11px] font-semibold cursor-pointer" style={{ backgroundColor: tf === activeTfId ? theme.accent : 'transparent', color: tf === activeTfId ? '#ffffff' : theme.muted }}>
              {tf}
            </button>
          ))}

          <div className="w-px h-5 bg-[#1f2633] mx-2" />

          {/* Chart style */}
          <span className="text-[10px] font-semibold tracking-wider uppercase" style={{ color: theme.muted }}>Style</span>
          {['candles', 'hollow', 'line', 'area'].map(style => (
            <button key={style} onClick={() => velaChartRef.current?.setPriceStyle?.(style)} className="px-2 h-[28px] text-[11px] font-medium cursor-pointer" style={{ backgroundColor: 'transparent', color: theme.muted, border: '1px solid transparent' }}>{style.charAt(0).toUpperCase() + style.slice(1)}</button>
          ))}

          <div className="w-px h-5 bg-[#1f2633] mx-2" />

          {/* Date picker */}
          <span className="text-[10px] font-semibold tracking-wider uppercase" style={{ color: theme.muted }}>Start</span>
          <select value={replayStartTime?.year ?? currentYear} onChange={e => setReplayStartTime(prev => prev ? { ...prev, year: parseInt(e.target.value) } : { year: parseInt(e.target.value), month: 1, day: 1, hour: 0, minute: 0 })} className="w-[55px] px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
            {yearOptions.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <span className="text-[10px]" style={{ color: theme.muted }}>-</span>
          <select value={replayStartTime?.month ?? 1} onChange={e => setReplayStartTime(prev => prev ? { ...prev, month: parseInt(e.target.value) } : { year: currentYear, month: parseInt(e.target.value), day: 1, hour: 0, minute: 0 })} className="w-[35px] px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
            {monthOptions.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
          <span className="text-[10px]" style={{ color: theme.muted }}>-</span>
          <select value={replayStartTime?.day ?? 1} onChange={e => setReplayStartTime(prev => prev ? { ...prev, day: parseInt(e.target.value) } : { year: currentYear, month: 1, day: parseInt(e.target.value), hour: 0, minute: 0 })} className="w-[35px] px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
            {dayOptions.map(d => <option key={d} value={d}>{d}</option>)}
          </select>
          <span className="text-[10px]" style={{ color: theme.muted }}>T</span>
          <select value={replayStartTime?.hour ?? 0} onChange={e => setReplayStartTime(prev => prev ? { ...prev, hour: parseInt(e.target.value) } : { year: currentYear, month: 1, day: 1, hour: parseInt(e.target.value), minute: 0 })} className="w-[35px] px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
            {hourOptions.map(h => <option key={h} value={h}>{h}</option>)}
          </select>
          <span className="text-[10px]" style={{ color: theme.muted }}>:</span>
          <select value={replayStartTime?.minute ?? 0} onChange={e => setReplayStartTime(prev => prev ? { ...prev, minute: parseInt(e.target.value) } : { year: currentYear, month: 1, day: 1, hour: 0, minute: parseInt(e.target.value) })} className="w-[35px] px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
            {minuteOptions.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>

        {/* Right: replay controls + indicators + theme */}
        <div className="flex items-center h-full gap-1 shrink-0">
          {/* Replay controls */}
          <div className="flex items-center gap-1 px-2 h-[32px] border rounded-none" style={{ borderColor: theme.border, backgroundColor: theme.panelAlt }}>
            {!isReplaying
              ? <button onClick={startReplay} className="px-2 h-[28px] text-[11px] font-bold cursor-pointer" style={{ backgroundColor: theme.accent, color: '#fff' }}>
                  ▶ Play Backtest
                </button>
              : <div className="flex items-center gap-1">
                  <button onClick={pauseReplay} className="px-1.5 h-[28px] text-[11px] font-semibold cursor-pointer" style={{ color: theme.text }}>
                    ⏸
                  </button>
                  <button onClick={stepReplay} className="px-1.5 h-[28px] text-[11px] font-semibold cursor-pointer" style={{ color: theme.text }}>
                    ▸
                  </button>
                  <button onClick={stopReplay} className="px-1.5 h-[28px] text-[11px] font-bold cursor-pointer" style={{ color: theme.bear }}>
                    ⏹
                  </button>
                </div>}
            {isReplaying && (
              <span className="text-[10px] font-semibold ml-1" style={{ color: theme.muted }}>
                {replayProgress.current} / {replayProgress.total}
              </span>
            )}
          </div>

          <div className="w-px h-20 bg-[#1f2633] mx-1" />

          {/* Replay speed */}
          <span className="text-[10px] font-semibold tracking-wider uppercase" style={{ color: theme.muted }}>Speed</span>
          <select value={replaySpeed} onChange={e => setReplaySpeed(parseInt(e.target.value))} className="w-[45px] px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
            <option value={1000}>1s</option>
            <option value={500}>500ms</option>
            <option value={250}>250ms</option>
            <option value={100}>100ms</option>
          </select>

          <div className="w-px h-20 bg-[#1f2633] mx-1" />

          {/* Cost controls */}
          <span className="text-[10px] font-semibold tracking-wider uppercase" style={{ color: theme.muted }}>Slippage</span>
          <select value={slippage} onChange={e => setSlippage(parseFloat(e.target.value))} className="w-[50px] px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
            <option value={0}>0</option>
            <option value={0.0001}>0.1 pip</option>
            <option value={0.0002}>0.2 pip</option>
            <option value={0.0005}>0.5 pip</option>
            <option value={0.001}>1 pip</option>
          </select>
          <span className="text-[10px] font-semibold tracking-wider uppercase ml-1" style={{ color: theme.muted }}>Comm</span>
          <select value={commissionPerLot} onChange={e => setCommissionPerLot(parseFloat(e.target.value))} className="w-[50px] px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
            <option value={0}>0</option>
            <option value={3.5}>$3.5/lot</option>
            <option value={7}>$7/lot</option>
          </select>

          <div className="w-px h-20 bg-[#1f2633] mx-1" />

          {/* Data source */}
          <span className="text-[10px] font-semibold tracking-wider uppercase" style={{ color: theme.muted }}>Data</span>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-2 h-[28px] text-[11px] font-medium cursor-pointer border" style={{ borderColor: theme.border, color: theme.text, backgroundColor: theme.panelAlt }}
            title="Import CSV"
          >
            Import CSV
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv"
            onChange={handleCsvImport}
            className="hidden"
          />
          <span className="text-[10px]" style={{ color: dataSource === 'csv' ? theme.bull : theme.muted }}>
            {dataSource === 'csv' ? 'CSV' : 'SYNTH'}
          </span>
          {csvError && (
            <span className="text-[10px] text-red-400 ml-1" title={csvError}>
              ⚠
            </span>
          )}
          <button onClick={loadDemoTicks} className="px-2 h-[28px] text-[11px] font-medium cursor-pointer border" style={{ borderColor: theme.border, color: theme.text, backgroundColor: theme.panelAlt }} title="Load synthetic ticks for the active symbol">
            Demo Ticks
          </button>
          <button onClick={() => tickFileInputRef.current?.click()} className="px-2 h-[28px] text-[11px] font-medium cursor-pointer border" style={{ borderColor: theme.border, color: theme.text, backgroundColor: theme.panelAlt }} title="Import tick CSV or JSON">
            Import Ticks
          </button>
          <input
            ref={tickFileInputRef}
            type="file"
            accept=".csv,.json"
            onChange={handleTickFile}
            className="hidden"
          />
          <span className="text-[10px]" style={{ color: ticks.length > 0 ? theme.text : theme.muted }}>
            {ticks.length > 0 ? `${ticks.length} ticks` : 'NO TICKS'}
          </span>
          {tickError && (
            <span className="text-[10px] text-red-400 ml-1" title={tickError}>
              ⚠
            </span>
          )}

          <div className="w-px h-20 bg-[#1f2633] mx-1" />

          {/* Indicators */}
          {[
            { id: 'ema', label: 'EMA' },
            { id: 'bollinger', label: 'Bollinger' },
            { id: 'macd', label: 'MACD' },
            { id: 'rsi', label: 'RSI' },
            { id: 'vwap', label: 'VWAP' },
            { id: 'supertrend', label: 'Supertrend' },
            { id: 'atr', label: 'ATR' },
            { id: 'stochastic', label: 'Stochastic' },
            { id: 'order-flow-cvd', label: 'CVD' },
            { id: 'order-flow-delta', label: 'Delta' },
            { id: 'order-flow-imbalance', label: 'Imbalance' },
            { id: 'order-flow-footprint', label: 'Footprint' },
            { id: 'order-flow-depth', label: 'Depth' },
          ].map(ind => (
            <button key={ind.id} onClick={() => handleIndicatorToggle(ind.id)} className="px-2 h-[32px] text-xs font-medium cursor-pointer" style={{ backgroundColor: activeIndicators.includes(ind.id) ? theme.accent : 'transparent', color: activeIndicators.includes(ind.id) ? '#ffffff' : theme.muted, border: activeIndicators.includes(ind.id) ? `1px solid ${theme.accent}` : '1px solid transparent' }}>{ind.label}</button>
          ))}
          <button onClick={() => setThemeMode(m => m === 'dark' ? 'light' : 'dark')} className="p-1.5 cursor-pointer hover:opacity-80" style={{ color: theme.text }} title="Toggle theme">
            {themeMode === 'dark' ? <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" /></svg> : <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" /></svg>}
          </button>
          <button onClick={() => setRightSidebarOpen(o => !o)} className="p-1.5 cursor-pointer hover:opacity-80" style={{ color: rightSidebarOpen ? theme.accent : theme.muted }} title="Toggle Right Panel">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C18.832 18.477 17.248 18 15 18s-3.332-.477 4.5-1.253m0-13v13" /></svg>
          </button>
          <button onClick={() => setBottomPaneOpen(o => !o)} className="p-1.5 cursor-pointer hover:opacity-80" style={{ color: bottomPaneOpen ? theme.accent : theme.muted }} title="Toggle Bottom Panel">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
        </div>
      </header>

      {/* Drawing tools toolbar */}
      <div className="h-[36px] w-full border-b shrink-0 z-20 flex items-center gap-1 px-2 overflow-x-auto" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border }}>
        <span className="text-[10px] font-semibold tracking-wider uppercase ml-1" style={{ color: theme.muted }}>Draw:</span>
        {[
          { id: null as string | null, label: 'Cursor' },
          { id: 'trend-line', label: 'Trend' },
          { id: 'horizontal-line', label: 'H-Line' },
          { id: 'vertical-line', label: 'V-Line' },
          { id: 'rectangle', label: 'Box' },
          { id: 'arrow', label: 'Arrow' },
          { id: 'long-position', label: 'Long SL→TP' },
          { id: 'short-position', label: 'Short SL→TP' },
          { id: 'fib-retracement', label: 'Fib' },
          { id: 'measure', label: 'Measure' },
        ].map(tool => (
          <button
            key={tool.id ?? 'cursor'}
            onClick={() => { setActiveTool(tool.id ?? null); velaChartRef.current?.setActiveTool?.(tool.id ?? null); }}
            className="px-2 h-[30px] text-[11px] font-medium cursor-pointer flex items-center gap-1" style={{
              backgroundColor: activeTool === tool.id ? theme.accent : 'transparent',
              color: activeTool === tool.id ? '#ffffff' : theme.muted,
              border: activeTool === tool.id ? `1px solid ${theme.accent}` : '1px solid transparent',
            }}
          >
            {tool.label}
          </button>
        ))}
        <div className="w-px h-5 bg-[#1f2633] mx-1" />
        <button onClick={() => { velaChartRef.current?.undo?.(); }} title="Undo" className="p-1 cursor-pointer" style={{ color: theme.muted }}>
          ↩
        </button>
        <button onClick={() => { velaChartRef.current?.redo?.(); }} title="Redo" className="p-1 cursor-pointer" style={{ color: theme.muted }}>
          ↪
        </button>
        <button onClick={() => { velaChartRef.current?.deleteSelected?.(); }} title="Delete selected" className="p-1 cursor-pointer" style={{ color: theme.bear }}>
          ×
        </button>
        <button onClick={() => { velaChartRef.current?.toggleEraser?.(); }} title="Eraser" className={`p-1 cursor-pointer`} style={{ color: velaChartRef.current?.isErasing?.() ? theme.accent : theme.muted }}>
          Eraser
        </button>
      </div>

      <div className="flex-1 flex overflow-hidden min-h-0">
        <LeftRail activeTool={activeTool ?? 'crosshair'} onToolSelect={setActiveTool} magnetMode={magnetMode} onMagnetToggle={() => setMagnetMode(m => !m)} onClearDrawings={() => {}} theme={theme} />

        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <div className="flex-1 relative min-h-[200px] overflow-hidden" style={{ backgroundColor: theme.bg }}>
              <VelaChart
              ref={velaChartRef}
              bars={activeBars}
              importedBars={dataSource === 'csv' ? (importedBars ?? []).map(b => ({
                time: b.time,
                open: b.open,
                high: b.high,
                low: b.low,
                close: b.close,
                volume: b.volume,
              })) : []}
              dataSource={dataSource}
              replayState={replayState}
              _onReplayAction={handleReplayAction}
              _startTime={startEpochMs ?? undefined}
              equityData={equityData}
              theme={themeMode}
              onReady={(ws) => { velaChartRef.current._workspace = ws; }}
            />
          </div>

          {bottomPaneOpen && (
            <div className="h-[200px] border-t flex shrink-0" style={{ backgroundColor: theme.panel, borderColor: theme.border }}>
              <div className="flex items-center gap-2 px-2 border-b shrink-0" style={{ borderColor: theme.border }}>
                {['RSI', 'Positions', 'History', 'Notes'].map((label, i) => {
                  const tab = i === 0 ? 'rsi' : i === 1 ? 'positions' : i === 2 ? 'history' : 'notes';
                  return (
                    <button
                      key={label}
                      onClick={() => { /* setBottomTab(tab) */ }}
                      className={`text-xs font-semibold border-b-2 cursor-pointer px-2 py-1 ${tab === 'rsi' ? `border-${theme.accent}` : 'border-transparent'} ${tab === 'rsi' ? 'text-text' : 'text-muted'}`}
                      style={{ borderColor: tab === 'rsi' ? theme.accent : 'transparent', color: tab === 'rsi' ? theme.text : theme.muted }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <div className="flex-1 overflow-auto p-3 text-[11px]" style={{ color: theme.muted }}>
                {backtestResult ? (
                  <div className="grid grid-cols-4 gap-4">
                    <div><div className="text-[10px]" style={{ color: theme.muted }}>Net P&L</div><div className="font-semibold" style={{ color: backtestResult.totalPnl >= 0 ? theme.bull : theme.bear }}>${backtestResult.totalPnl.toFixed(2)}</div></div>
                    <div><div className="text-[10px]" style={{ color: theme.muted }}>Max DD%</div><div className="font-semibold" style={{ color: theme.bear }}>{backtestResult.maxDrawdownPct.toFixed(2)}%</div></div>
                    <div><div className="text-[10px]" style={{ color: theme.muted }}>Win Rate</div><div className="font-semibold" style={{ color: theme.text }}>{backtestResult.winRate.toFixed(1)}%</div></div>
                    <div><div className="text-[10px]" style={{ color: theme.muted }}>Trades</div><div className="font-semibold" style={{ color: theme.text }}>{backtestResult.totalTrades}</div></div>
                  </div>
                ) : (
                  <div>No backtest results yet. Run a backtest to see results.</div>
                )}
              </div>
            </div>
          )}
        </main>

        {rightSidebarOpen && (
          <aside className="w-[320px] border-l flex flex-col shrink-0 overflow-hidden" style={{ backgroundColor: theme.panel, borderColor: theme.border }}>
            <div className="h-[36px] grid grid-cols-3 border-b shrink-0" style={{ borderColor: theme.border }}>
              {['Watchlist', 'Objects', 'Alerts'].map((label, i) => {
                const tab = i === 0 ? 'watchlist' : i === 1 ? 'objects' : 'alerts';
                return (
                  <button
                    key={label}
                    onClick={() => setSidebarTab(tab)}
                    className={`text-xs font-semibold border-b-2 cursor-pointer ${sidebarTab === tab ? `border-${theme.accent === '#2962ff' ? 'blue-500' : 'accent'}` : 'border-transparent'} ${sidebarTab === tab ? 'text-text' : 'text-muted'}`}
                    style={{ borderColor: sidebarTab === tab ? theme.accent : 'transparent', color: sidebarTab === tab ? theme.text : theme.muted }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              {sidebarTab === 'watchlist' && (
                <div className="p-3 space-y-2">
                  <label className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: theme.muted }}>Watchlist</label>
                  <div className="space-y-1">
                    {SYMBOLS.map(s => {
                      const q = SYMBOL_BASE_PRICES[s.id];
                      const chg = ((q.bid - 1.08420) / 1.08420) * 100;
                      const active = s.id === activeSymbolId;
                      return (
                        <div
                          key={s.id}
                          onClick={() => setActiveSymbolId(s.id)}
                          className="flex items-center justify-between px-2 py-1.5 text-[11px] border rounded-none cursor-pointer transition-colors"
                          style={{
                            backgroundColor: active ? theme.panelAlt : 'transparent',
                            borderColor: active ? theme.accent : 'transparent',
                            borderLeftWidth: '2px',
                            borderLeftStyle: 'solid',
                            borderLeftColor: active ? theme.accent : 'transparent',
                          }}
                        >
                          <div className="font-semibold truncate" style={{ color: theme.text }}>
                            {s.name}
                          </div>
                          <div className="text-right text-[10px]">
                            <span className="font-medium" style={{ color: theme.text }}>
                              {q.bid.toFixed(s.digits)}
                            </span>
                            <span className="ml-1" style={{ color: chg >= 0 ? theme.bull : theme.bear }}>
                              {chg >= 0 ? '+' : ''}{chg.toFixed(2)}%
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="pt-2 border-t" style={{ borderColor: theme.border }}>
                    <label className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: theme.muted }}>Export</label>
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        onClick={() => exportBars(activeBars)}
                        className="px-1.5 py-1 text-[10px] border rounded-none cursor-pointer hover:opacity-90" style={{ backgroundColor: theme.panelAlt, color: theme.text, borderColor: theme.border }}
                        disabled={!activeBars || activeBars.length === 0}
                        title="Export bars to IndexedDB"
                      >
                        Bars
                      </button>
                      <button
                        onClick={() => {
                          const trades = backtestResult?.trades || [];
                          const csv = trades.map(t => `${t.id},${t.symbol},${t.side},${t.entry},${t.exit},${t.pnl},${t.r_multiple},${t.close_time_ms}`).join('\n');
                          const blob = new Blob([csv], { type: 'text/csv' });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = `trades-${activeSymbolId}-${activeTfId}.csv`;
                          document.body.appendChild(a);
                          a.click();
                          document.body.removeChild(a);
                          URL.revokeObjectURL(url);
                        }}
                        className="px-1.5 py-1 text-[10px] border rounded-none cursor-pointer hover:opacity-90" style={{ backgroundColor: theme.panelAlt, color: theme.text, borderColor: theme.border }}
                        disabled={!backtestResult?.trades || backtestResult.trades.length === 0}
                        title="Export trades to CSV"
                      >
                        Trades CSV
                      </button>
                    </div>
                  </div>
                </div>
              )}
              {sidebarTab === 'objects' && (
                <div className="p-3">
                  <label className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: theme.muted }}>Drawing Objects</label>
                  <div className="text-[11px] text-muted">
                    No objects drawn yet. Use the drawing toolbar on the left.
                  </div>
                </div>
              )}
              {sidebarTab === 'alerts' && (
                <div className="p-3">
                  <label className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: theme.muted }}>Alerts</label>
                  <div className="text-[11px] text-muted">
                    No alerts configured.
                  </div>
                </div>
              )}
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
            <EquityCurve equityCurve={backtestResult.equityCurve} theme={theme} width={340} height={200} />
          </div>
          <div className="text-[9px] mt-1" style={{ color: theme.muted }}>
            Equity curve canvas (render below)
          </div>
        </div>
      )}
    </div>
  );
}