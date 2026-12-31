import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { VelaWorkspace, type VelaWorkspaceHandle } from './components/VelaWorkspace';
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

function generateSyntheticBars(symbolId: string, timeframe: string, count: number = 500): BarData[] {
  const basePrice = SYMBOL_BASE_PRICES[symbolId]?.bid || 1.0;
  const tfMinutes = timeframe === '1m' ? 1 : timeframe === '5m' ? 5 : timeframe === '15m' ? 15 : timeframe === '30m' ? 30 : timeframe === '1H' ? 60 : timeframe === '4H' ? 240 : timeframe === '1D' ? 1440 : 60;
  const now = Date.now();
  const bars: BarData[] = [];
  let price = basePrice;
  
  for (let i = count - 1; i >= 0; i--) {
    const time = now - i * tfMinutes * 60 * 1000;
    const change = (Math.random() - 0.5) * 0.002 * Math.sqrt(tfMinutes);
    price = Math.max(0.0001, price + price * change);
    const open = price;
    const high = price * (1 + Math.random() * 0.001);
    const low = price * (1 - Math.random() * 0.001);
    const close = price + (Math.random() - 0.5) * 0.001 * price;
    const volume = Math.random() * 1000 + 100;
    
    bars.push({
      time,
      open,
      high,
      low,
      close,
      volume,
    });
  }
  return bars;
}

export default function App() {
  const [themeMode, setThemeMode] = useState<'dark' | 'light'>('dark');
  const [activeSymbolId, setActiveSymbolId] = useState('EURUSD');
  const [activeTfId, setActiveTfId] = useState('15m');
  const [chartStyle, setChartStyle] = useState<'candles' | 'hollow' | 'line' | 'area'>('candles');
  const [rightSidebarOpen, setRightSidebarOpen] = useState(true);
  const [bottomPaneOpen, setBottomPaneOpen] = useState(true);
  const [bottomTab, setBottomTab] = useState<'rsi' | 'positions' | 'history' | 'notes'>('rsi');
  const [sidebarTab, setSidebarTab] = useState<'watchlist' | 'objects' | 'alerts'>('watchlist');
  const [_activeTool, _setActiveTool] = useState<string | null>(null);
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
  const velaWorkspaceRef = useRef<VelaWorkspaceHandle>(null);

  // Compute start epoch from date picker
  const startEpochMs = useMemo(() => {
    if (!replayStartTime) return null;
    const { year, month, day, hour, minute } = replayStartTime;
    return Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  }, [replayStartTime]);

  // Use imported bars when dataSource is 'csv', otherwise chart-generated bars, fallback to synthetic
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
    const chartBars = velaWorkspaceRef.current?.getBars?.();
    if (chartBars && chartBars.length > 0) return chartBars;
    return generateSyntheticBars(activeSymbolId, activeTfId, 500);
  }, [velaWorkspaceRef, dataSource, importedBars, activeSymbolId, activeTfId, startEpochMs]);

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
          setChartStyle(savedWs.chartStyle);
          setActiveIndicators(savedWs.activeIndicators);
          setMagnetMode(savedWs.magnetMode);
          setSlippage(savedWs.slippage);
          setCommissionPerLot(savedWs.commissionPerLot);
          setReplayStartTime(savedWs.replayStartTime);
          setReplaySpeed(savedWs.replaySpeed);
          setSidebarTab(savedWs.sidebarTab);
          setRightSidebarOpen(savedWs.rightSidebarOpen);
          setBottomPaneOpen(savedWs.bottomPaneOpen);
          setBottomTab(savedWs.bottomTab);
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
          chartStyle,
          activeIndicators,
          magnetMode,
          slippage,
          commissionPerLot,
          replayStartTime,
          replaySpeed,
          sidebarTab,
          rightSidebarOpen,
          bottomPaneOpen,
          bottomTab,
        });
      } catch (e) {
        console.warn('Failed to persist workspace:', e);
      }
    }
    persist();
  }, [themeMode, activeSymbolId, activeTfId, chartStyle, activeIndicators, magnetMode, slippage, commissionPerLot, replayStartTime, replaySpeed, sidebarTab, rightSidebarOpen, bottomPaneOpen, bottomTab, isIdbAvailable]);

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
    velaWorkspaceRef.current?.replay?.play?.(0);
  }, [startEpochMs, activeSymbolId, activeTfId, symbol.pip, quote.bid, quote.ask, replaySpeed, activeBars, slippage, commissionPerLot, setCurrentReplayBar]);

  const stopReplay = useCallback(() => {
    setIsReplaying(false);
    setReplayProgress({ current: 0, total: 0 });
    velaWorkspaceRef.current?.replay?.stop?.();
  }, []);

  const pauseReplay = useCallback(() => {
    setIsReplaying(false);
    velaWorkspaceRef.current?.replay?.pause?.();
  }, []);

  const stepReplay = useCallback(() => {
    velaWorkspaceRef.current?.replay?.step?.();
  }, []);

  const handleReplayChange = useCallback((playing: boolean, currentIndex: number, total: number) => {
    setIsReplaying(playing);
    setReplayProgress({ current: currentIndex, total });
  }, []);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col select-none" style={{ fontFamily: 'system-ui, sans-serif', fontSize: '13px', backgroundColor: theme.bg, color: theme.text }}>
      <style>{`
        * { box-sizing: border-box; border-radius: 0px !important; box-shadow: none !important; }
        ::-webkit-scrollbar { width: 5px; height: 5px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: ${theme.border}; }
        input, select, textarea { color: ${theme.text}; background: ${theme.panelAlt}; border: 1px solid ${theme.border}; }
      `}</style>

      {/* Vela Workspace - native UI with native topbar, sidebar, drawing toolbar, bottombar */}
      <VelaWorkspace
        ref={velaWorkspaceRef}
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
        symbol={activeSymbolId}
        timeframe={activeTfId}
        theme={themeMode}
        onReplayChange={handleReplayChange}
        onReady={(ws) => { if (velaWorkspaceRef.current) velaWorkspaceRef.current._workspace = ws; }}
      />

      {/* Custom floating panel for controls not in Vela native UI */}
      <div className="fixed top-16 right-4 z-50 w-[280px] p-3 rounded-none" style={{ backgroundColor: theme.panel, border: `1px solid ${theme.border}`, color: theme.text }}>
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-bold" style={{ color: theme.accent }}>Controls</span>
        </div>
        
        {/* Date picker for replay start */}
        <div className="mb-3">
          <span className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Replay Start</span>
          <div className="flex items-center gap-1">
            <select value={replayStartTime?.year ?? new Date().getUTCFullYear()} onChange={e => setReplayStartTime(prev => prev ? { ...prev, year: parseInt(e.target.value) } : { year: parseInt(e.target.value), month: 1, day: 1, hour: 0, minute: 0 })} className="w-[55px] px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
              {Array.from({ length: 10 }, (_, i) => new Date().getUTCFullYear() - i).map(y => <option key={y} value={y}>{y}</option>)}
            </select>
            <span style={{ color: theme.muted }}>-</span>
            <select value={replayStartTime?.month ?? 1} onChange={e => setReplayStartTime(prev => prev ? { ...prev, month: parseInt(e.target.value) } : { year: new Date().getUTCFullYear(), month: parseInt(e.target.value), day: 1, hour: 0, minute: 0 })} className="w-[35px] px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
              {[1,2,3,4,5,6,7,8,9,10,11,12].map(m => <option key={m} value={m}>{m}</option>)}
            </select>
            <span style={{ color: theme.muted }}>-</span>
            <select value={replayStartTime?.day ?? 1} onChange={e => setReplayStartTime(prev => prev ? { ...prev, day: parseInt(e.target.value) } : { year: new Date().getUTCFullYear(), month: 1, day: parseInt(e.target.value), hour: 0, minute: 0 })} className="w-[35px] px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
              {Array.from({ length: 31 }, (_, i) => i + 1).map(d => <option key={d} value={d}>{d}</option>)}
            </select>
            <span style={{ color: theme.muted }}>T</span>
            <select value={replayStartTime?.hour ?? 0} onChange={e => setReplayStartTime(prev => prev ? { ...prev, hour: parseInt(e.target.value) } : { year: new Date().getUTCFullYear(), month: 1, day: 1, hour: parseInt(e.target.value), minute: 0 })} className="w-[35px] px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
              {Array.from({ length: 24 }, (_, i) => i).map(h => <option key={h} value={h}>{h}</option>)}
            </select>
            <span style={{ color: theme.muted }}>:</span>
            <select value={replayStartTime?.minute ?? 0} onChange={e => setReplayStartTime(prev => prev ? { ...prev, minute: parseInt(e.target.value) } : { year: new Date().getUTCFullYear(), month: 1, day: 1, hour: 0, minute: parseInt(e.target.value) })} className="w-[35px] px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
              {Array.from({ length: 60 }, (_, i) => i).map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
        </div>

        {/* Replay controls */}
        <div className="flex items-center gap-1 mb-3">
          {!isReplaying
            ? <button onClick={startReplay} className="px-2 h-[26px] text-[11px] font-bold cursor-pointer flex-1" style={{ backgroundColor: theme.accent, color: '#fff' }}>
                ▶ Play Backtest
              </button>
            : <div className="flex items-center gap-1 w-full">
                <button onClick={pauseReplay} className="px-1.5 h-[26px] text-[11px] font-semibold cursor-pointer flex-1" style={{ color: theme.text, backgroundColor: theme.panelAlt, border: `1px solid ${theme.border}` }}>
                  ⏸
                </button>
                <button onClick={stepReplay} className="px-1.5 h-[26px] text-[11px] font-semibold cursor-pointer flex-1" style={{ color: theme.text, backgroundColor: theme.panelAlt, border: `1px solid ${theme.border}` }}>
                  ▸
                </button>
                <button onClick={stopReplay} className="px-1.5 h-[26px] text-[11px] font-bold cursor-pointer flex-1" style={{ color: theme.bear, backgroundColor: theme.panelAlt, border: `1px solid ${theme.border}` }}>
                  ⏹
                </button>
              </div>}
          {isReplaying && (
            <span className="text-[10px] font-semibold ml-1" style={{ color: theme.muted }}>
              {replayProgress.current} / {replayProgress.total}
            </span>
          )}
        </div>

        {/* Replay speed */}
        <div className="mb-3">
          <span className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Speed</span>
          <select value={replaySpeed} onChange={e => setReplaySpeed(parseInt(e.target.value))} className="w-full px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
            <option value={1000}>1s</option>
            <option value={500}>500ms</option>
            <option value={250}>250ms</option>
            <option value={100}>100ms</option>
          </select>
        </div>

        {/* Cost controls */}
        <div className="grid grid-cols-2 gap-2 mb-3">
          <div>
            <span className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Slippage</span>
            <select value={slippage} onChange={e => setSlippage(parseFloat(e.target.value))} className="w-full px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
              <option value={0}>0</option>
              <option value={0.0001}>0.1 pip</option>
              <option value={0.0002}>0.2 pip</option>
              <option value={0.0005}>0.5 pip</option>
              <option value={0.001}>1 pip</option>
            </select>
          </div>
          <div>
            <span className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Comm</span>
            <select value={commissionPerLot} onChange={e => setCommissionPerLot(parseFloat(e.target.value))} className="w-full px-1 py-1 text-[10px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
              <option value={0}>0</option>
              <option value={3.5}>$3.5/lot</option>
              <option value={7}>$7/lot</option>
            </select>
          </div>
        </div>

        {/* Data source */}
        <div className="mb-3">
          <span className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Data</span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => fileInputRef.current?.click()}
              className="px-2 h-[26px] text-[11px] font-medium cursor-pointer border flex-1" style={{ borderColor: theme.border, color: theme.text, backgroundColor: theme.panelAlt }}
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
          </div>
          <div className="flex items-center gap-1 mt-1">
            <button onClick={loadDemoTicks} className="px-2 h-[26px] text-[11px] font-medium cursor-pointer border flex-1" style={{ borderColor: theme.border, color: theme.text, backgroundColor: theme.panelAlt }} title="Load synthetic ticks for the active symbol">
              Demo Ticks
            </button>
            <button onClick={() => tickFileInputRef.current?.click()} className="px-2 h-[26px] text-[11px] font-medium cursor-pointer border flex-1" style={{ borderColor: theme.border, color: theme.text, backgroundColor: theme.panelAlt }} title="Import tick CSV or JSON">
              Import Ticks
            </button>
            <input
              ref={tickFileInputRef}
              type="file"
              accept=".csv,.json"
              onChange={handleTickFile}
              className="hidden"
            />
          </div>
          <span className="text-[10px]" style={{ color: ticks.length > 0 ? theme.text : theme.muted }}>
            {ticks.length > 0 ? `${ticks.length} ticks` : 'NO TICKS'}
          </span>
          {tickError && (
            <span className="text-[10px] text-red-400 ml-1" title={tickError}>
              ⚠
            </span>
          )}
        </div>
      </div>

      {/* Custom floating backtest results panel */}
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
            Equity curve
          </div>
        </div>
      )}
    </div>
  );
}