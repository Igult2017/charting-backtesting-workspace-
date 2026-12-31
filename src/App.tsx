import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { VelaWorkspace, type VelaWorkspaceHandle } from './components/VelaWorkspace';
import EquityCurve from './components/EquityCurve';
import { BacktestResult, runBacktest } from './lib/backtest';
import {
  importBars,
  exportBars,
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
  const [chartStyle, setChartStyle] = useState<'candles' | 'hollow' | 'line' | 'area'>('candles');
  const [rightSidebarOpen, setRightSidebarOpen] = useState(true);
  const [bottomPaneOpen, setBottomPaneOpen] = useState(true);
  const [bottomTab, setBottomTab] = useState<'rsi' | 'positions' | 'history' | 'notes'>('rsi');
  const [sidebarTab, setSidebarTab] = useState<'watchlist' | 'objects' | 'alerts'>('watchlist');
  const [_activeTool, _setActiveTool] = useState<string | null>(null);
  const [magnetMode, setMagnetMode] = useState(false);
  const [backtestResult, setBacktestResult] = useState<BacktestResult | null>(null);
  const [activeIndicators, setActiveIndicators] = useState<string[]>([]);

  // Multi-chart layout state
  const [activeLayout, setActiveLayout] = useState('2x2');

  // Replay / backtest state
  const [replaySpeed, setReplaySpeed] = useState(500);
  const [slippage, setSlippage] = useState(0.0001);
  const [commissionPerLot, setCommissionPerLot] = useState(0.0);

  // Data source state
  const [importedBars, setImportedBars] = useState<Candle[] | null>(null);
  const [dataSource, setDataSource] = useState<'synthetic' | 'csv'>('synthetic');
  const [isIdbAvailable, setIsIdbAvailable] = useState<boolean>(false);

  const velaWorkspaceRef = useRef<VelaWorkspaceHandle>(null);

  // Generate 5m base bars (finest timeframe for resampling)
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
    return generateSyntheticBars(activeSymbolId, '5m', 500);
  }, [velaWorkspaceRef, dataSource, importedBars, activeSymbolId]);

  useEffect(() => {
    async function initPersistence() {
      const available = checkIdbAvailable();
      setIsIdbAvailable(available);
      if (!available) return;

      try {
        const [savedWs, importedBars, result] = await Promise.all([
          importWorkspace(),
          importBars(),
          importResult(),
        ]);

        if (savedWs) {
          setThemeMode(savedWs.themeMode);
          setActiveSymbolId(savedWs.activeSymbolId);
          setChartStyle(savedWs.chartStyle);
          setActiveIndicators(savedWs.activeIndicators);
          setMagnetMode(savedWs.magnetMode);
          setSlippage(savedWs.slippage);
          setCommissionPerLot(savedWs.commissionPerLot);
          setReplaySpeed(savedWs.replaySpeed);
          setSidebarTab(savedWs.sidebarTab);
          setRightSidebarOpen(savedWs.rightSidebarOpen);
          setBottomPaneOpen(savedWs.bottomPaneOpen);
          setBottomTab(savedWs.bottomTab);
          setActiveLayout(savedWs.activeLayout ?? '2x2');
        }
        if (importedBars) {
          setImportedBars(importedBars);
          setDataSource('csv');
        }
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
          activeTfId: '5m',
          chartStyle,
          activeIndicators,
          magnetMode,
          slippage,
          commissionPerLot,
          replaySpeed,
          sidebarTab,
          rightSidebarOpen,
          bottomPaneOpen,
          bottomTab,
          activeLayout,
        });
      } catch (e) {
        console.warn('Failed to persist workspace:', e);
      }
    }
    persist();
  }, [themeMode, activeSymbolId, chartStyle, activeIndicators, magnetMode, slippage, commissionPerLot, replaySpeed, sidebarTab, rightSidebarOpen, bottomPaneOpen, bottomTab, activeLayout, isIdbAvailable]);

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

  const startReplay = useCallback(() => {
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
      const result = runBacktest(bts, activeSymbolId, '5m', params, quote.bid, quote.ask, slippage, commissionPerLot);
      setBacktestResult(result);
    } catch (e) {
      console.error('Backtest error:', e);
    }

    void velaWorkspaceRef.current?.replay?.play?.(0, replaySpeed);
  }, [activeSymbolId, symbol.pip, quote.bid, quote.ask, replaySpeed, activeBars, slippage, commissionPerLot]);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col select-none" style={{ fontFamily: 'Jost, sans-serif', fontSize: '13px', backgroundColor: theme.bg, color: theme.text }}>
      <style>{`
        * { box-sizing: border-box; border-radius: 0px !important; box-shadow: none !important; }
        ::-webkit-scrollbar { width: 5px; height: 5px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: ${theme.border}; }
        input, select, textarea { color: ${theme.text}; background: ${theme.panelAlt}; border: 1px solid ${theme.border}; }
      `}</style>

      {/* Vela Workspace - native UI with native topbar, sidebar, drawing toolbar, bottombar */}
      <div className="flex-1 min-h-0 relative">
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
          timeframe="5m"  // Base timeframe for resampling
          theme={themeMode}
          layout={activeLayout}
          onReplayClick={startReplay}
          onReady={(ws) => { if (velaWorkspaceRef.current) velaWorkspaceRef.current._workspace = ws; }}
        />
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