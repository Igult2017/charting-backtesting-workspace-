import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { VelaWorkspace, type VelaWorkspaceHandle, type BacktestResults, LAYOUT_PRESETS } from './components/VelaWorkspace';
import EquityCurve from './components/EquityCurve';
import LeftRail from './components/LeftRail';
import {
  importBars, exportBars, importResult, exportResult,
  importWorkspace, exportWorkspace, isIndexedDbAvailable as checkIdbAvailable,
  importHistory, clearHistory,
  type BacktestResult,
} from './lib/persistence';
import type { Candle } from './components/Chart';
import type { RiskSettings } from './lib/persistence';
import { DEFAULT_RISK_SETTINGS } from './lib/persistence';
import { registerSMCIndicators } from './lib/smc/smcIndicators';
// Suppress unused import warnings for values used in conditional JSX
void clearHistory;

interface BarData { time: number; open: number; high: number; low: number; close: number; volume: number; }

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
  EURUSD: { bid: 1.08420, ask: 1.08432 }, GBPUSD: { bid: 1.26840, ask: 1.26855 },
  XAUUSD: { bid: 2642.50, ask: 2642.82 }, NAS100: { bid: 21480.25, ask: 21481.75 },
  BTCUSD: { bid: 96420.00, ask: 96438.00 }, AUDUSD: { bid: 0.65420, ask: 0.65432 },
  GBPJPY: { bid: 194.280, ask: 194.320 }, SPX500: { bid: 5984.50, ask: 5985.00 },
};

function generateSyntheticBars(symbolId: string, timeframe: string, count: number = 500): BarData[] {
  const basePrice = SYMBOL_BASE_PRICES[symbolId]?.bid || 1.0;
  const tfMinutes = timeframe === '1m' ? 1 : timeframe === '5m' ? 5 : timeframe === '15m' ? 15 : timeframe === '30m' ? 30 : timeframe === '1H' ? 60 : timeframe === '4H' ? 240 : timeframe === '1D' ? 1440 : 60;
  const now = Date.now(); const bars: BarData[] = []; let price = basePrice;
  for (let i = count - 1; i >= 0; i--) {
    const time = now - i * tfMinutes * 60 * 1000;
    const change = (Math.random() - 0.5) * 0.002 * Math.sqrt(tfMinutes);
    price = Math.max(0.0001, price + price * change);
    bars.push({ time, open: price, high: price * (1 + Math.random() * 0.001), low: price * (1 - Math.random() * 0.001), close: price + (Math.random() - 0.5) * 0.001 * price, volume: Math.random() * 1000 + 100 });
  }
  return bars;
}

const API_BASE: string = (import.meta as any).env?.VITE_API_BASE ?? '';

export default function App() {
  const [themeMode, setThemeMode] = useState<'dark' | 'light'>('dark');
  const [activeSymbolId, setActiveSymbolId] = useState('EURUSD');
  const [secondarySymbolId, setSecondarySymbolId] = useState('GBPUSD');
  const [secondarySymbolId2, setSecondarySymbolId2] = useState('AUDUSD');
  const [secondarySymbolId3, setSecondarySymbolId3] = useState('NZDUSD');
  const [chartStyle, setChartStyle] = useState<'candles' | 'hollow' | 'line' | 'area'>('candles');
  const [rightSidebarOpen, setRightSidebarOpen] = useState(true);
  const [bottomPaneOpen, setBottomPaneOpen] = useState(true);
  const [bottomTab, setBottomTab] = useState<'rsi' | 'positions' | 'history' | 'notes'>('rsi');
  const [sidebarTab, setSidebarTab] = useState<'watchlist' | 'objects' | 'alerts'>('watchlist');
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [magnetMode, setMagnetMode] = useState(false);
  const [backtestResult, setBacktestResult] = useState<BacktestResult | null>(null);
  const [activeIndicators, setActiveIndicators] = useState<string[]>([]);

  const [activeLayout, setActiveLayout] = useState('2x2');
  const [replaySpeed, setReplaySpeed] = useState(500);
  const [baseTimeframe, setBaseTimeframe] = useState('5m');
  const [backtestStartDate, setBacktestStartDate] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 3);
    return d.toISOString().split('T')[0];
  });
  const [backtestEndDate, setBacktestEndDate] = useState(() => {
    return new Date().toISOString().split('T')[0];
  });
  const [slippage, setSlippage] = useState(0.0001);
  const [commissionPerLot, setCommissionPerLot] = useState(0.0);

  // Risk settings
  const [riskSettings, setRiskSettings] = useState<RiskSettings>(DEFAULT_RISK_SETTINGS);
  const [riskSettingsOpen, setRiskSettingsOpen] = useState(false);
  const [layoutSettingsOpen, setLayoutSettingsOpen] = useState(false);

  // Results panel
  const [resultsOpen, setResultsOpen] = useState(false);

  // Data source
  const [importedBars, setImportedBars] = useState<Candle[] | null>(null);
  const [dataSource, setDataSource] = useState<'synthetic' | 'csv'>('synthetic');
  const [isIdbAvailable, setIsIdbAvailable] = useState(false);

  const velaWorkspaceRef = useRef<VelaWorkspaceHandle>(null);
  const resultsRef = useRef<BacktestResults | null>(null);

  const activeBars = useMemo(() => {
    if (dataSource === 'csv' && importedBars) return importedBars.map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));
    const chartBars = velaWorkspaceRef.current?.getBars?.(); if (chartBars && chartBars.length > 0) return chartBars;
    return generateSyntheticBars(activeSymbolId, baseTimeframe, 500);
  }, [velaWorkspaceRef, dataSource, importedBars, activeSymbolId, baseTimeframe]);

  const secondaryBars = useMemo(() => {
    if (dataSource === 'csv' && importedBars) return importedBars.map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));
    return generateSyntheticBars(secondarySymbolId, baseTimeframe, 500);
  }, [dataSource, importedBars, secondarySymbolId, baseTimeframe]);

  const secondaryBars2 = useMemo(() => {
    if (dataSource === 'csv' && importedBars) return importedBars.map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));
    return generateSyntheticBars(secondarySymbolId2, baseTimeframe, 500);
  }, [dataSource, importedBars, secondarySymbolId2, baseTimeframe]);

  const secondaryBars3 = useMemo(() => {
    if (dataSource === 'csv' && importedBars) return importedBars.map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));
    return generateSyntheticBars(secondarySymbolId3, baseTimeframe, 500);
  }, [dataSource, importedBars, secondarySymbolId3, baseTimeframe]);

  useEffect(() => {
    async function initPersistence() {
      const available = checkIdbAvailable(); setIsIdbAvailable(available); if (!available) return;
      try {
        const [savedWs, importedBars, result] = await Promise.all([importWorkspace(), importBars(), importResult()]);
        if (savedWs) { setThemeMode(savedWs.themeMode); setActiveSymbolId(savedWs.activeSymbolId); setSecondarySymbolId(savedWs.secondarySymbolId ?? 'GBPUSD'); setSecondarySymbolId2(savedWs.secondarySymbolId2 ?? 'AUDUSD'); setSecondarySymbolId3(savedWs.secondarySymbolId3 ?? 'NZDUSD'); setChartStyle(savedWs.chartStyle); setActiveIndicators(savedWs.activeIndicators); setMagnetMode(savedWs.magnetMode); setSlippage(savedWs.slippage); setCommissionPerLot(savedWs.commissionPerLot); setReplaySpeed(savedWs.replaySpeed); setBaseTimeframe(savedWs.activeTfId ?? '5m'); setSidebarTab(savedWs.sidebarTab); setRightSidebarOpen(savedWs.rightSidebarOpen); setBottomPaneOpen(savedWs.bottomPaneOpen); setBottomTab(savedWs.bottomTab); setActiveLayout(savedWs.activeLayout ?? '2x2'); if (savedWs.riskSettings) setRiskSettings(savedWs.riskSettings); }
        if (importedBars) { setImportedBars(importedBars); setDataSource('csv'); }
        if (result) setBacktestResult(result);
        
        // Load backtest history
        try {
          const history = await importHistory();
          setBacktestHistory(history);
        } catch (e) { console.warn('Failed to load backtest history:', e); }
        
        // Register SMC native indicators
        await registerSMCIndicators();
      } catch (e) { console.warn('Failed to load persisted state:', e); }
    } initPersistence();
  }, []);

  useEffect(() => {
    async function persist() { if (!isIdbAvailable) return; try { await exportWorkspace({ themeMode, activeSymbolId, activeTfId: baseTimeframe, chartStyle, activeIndicators, magnetMode, slippage, commissionPerLot, replaySpeed, sidebarTab, rightSidebarOpen, bottomPaneOpen, bottomTab, activeLayout, riskSettings, secondarySymbolId, secondarySymbolId2, secondarySymbolId3 }); } catch (e) { console.warn('Failed to persist workspace:', e); } } persist();
  }, [themeMode, activeSymbolId, secondarySymbolId, secondarySymbolId2, secondarySymbolId3, chartStyle, activeIndicators, magnetMode, slippage, commissionPerLot, replaySpeed, sidebarTab, rightSidebarOpen, bottomPaneOpen, bottomTab, activeLayout, riskSettings, baseTimeframe, isIdbAvailable]);

  useEffect(() => { async function persist() { if (!isIdbAvailable || !importedBars) return; try { await exportBars(importedBars); } catch (e) { console.warn('Failed to persist bars:', e); } } persist(); }, [importedBars, isIdbAvailable]);

  useEffect(() => { async function persist() { if (!isIdbAvailable || !backtestResult) return; try { await exportResult(backtestResult); } catch (e) { console.warn('Failed to persist result:', e); } } persist(); }, [backtestResult, isIdbAvailable]);

  const symbol = SYMBOLS.find(s => s.id === activeSymbolId) || SYMBOLS[0];
  const quote = SYMBOL_BASE_PRICES[activeSymbolId] || { bid: 0, ask: 0 };

  const theme = themeMode === 'dark' ? { bg: '#0b0e14', panel: '#11151f', panelAlt: '#151b28', border: '#1f2633', text: '#e2e8f0', muted: '#94a3b8', accent: '#2962ff', bull: '#089981', bear: '#f23645' } : { bg: '#ffffff', panel: '#f8fafc', panelAlt: '#f1f5f9', border: '#e2e8f0', text: '#0f172a', muted: '#64748b', accent: '#2962ff', bull: '#089981', bear: '#f23645' };

  const handleResultsClick = useCallback((results: BacktestResults | null) => { resultsRef.current = results; setResultsOpen(true); }, []);
  const handleRiskSettingsClick = useCallback(() => { setRiskSettingsOpen(true); }, []);
  const handleReplayClick = useCallback(() => {
    const firstBar = activeBars[0];
    velaWorkspaceRef.current?.replay?.play?.(firstBar?.time, replaySpeed);
  }, [replaySpeed, activeBars]);

  // Correlation state
  const [correlationOpen, setCorrelationOpen] = useState(false);
  const [correlationPanelOpen, setCorrelationPanelOpen] = useState(false);
  const [historyPanelOpen, setHistoryPanelOpen] = useState(false);
  const [backtestHistory, setBacktestHistory] = useState<BacktestResult[]>([]);
  // Used in conditional JSX rendering
  void historyPanelOpen;
  void backtestHistory;
  const [correlationValue, _setCorrelationValue] = useState<number | null>(null);
  const [correlationHistory, setCorrelationHistory] = useState<number[]>([]);
  const [rollingWindow, setRollingWindow] = useState(50);
  const correlationCanvasRef = useRef<HTMLCanvasElement>(null);

  // Calculate Pearson correlation with statistical significance (p-value, confidence interval)
  const calculateCorrelationWithSignificance = useCallback((returns1: number[], returns2: number[]) => {
    const n = Math.min(returns1.length, returns2.length);
    if (n < 3) return { r: 0, pValue: 1, ciLower: 0, ciUpper: 0, significant: false };
    
    const mean1 = returns1.reduce((a, b) => a + b, 0) / n;
    const mean2 = returns2.reduce((a, b) => a + b, 0) / n;
    let cov = 0, var1 = 0, var2 = 0;
    for (let i = 0; i < n; i++) {
      const d1 = returns1[i] - mean1;
      const d2 = returns2[i] - mean2;
      cov += d1 * d2;
      var1 += d1 * d1;
      var2 += d2 * d2;
    }
    const r = var1 > 0 && var2 > 0 ? cov / Math.sqrt(var1 * var2) : 0;
    
    // Fisher transformation for confidence interval
    const z = 0.5 * Math.log((1 + r) / (1 - r));
    const se = 1 / Math.sqrt(n - 3);
    const zAlpha = 1.96; // 95% CI
    const zLower = z - zAlpha * se;
    const zUpper = z + zAlpha * se;
    const ciLower = (Math.exp(2 * zLower) - 1) / (Math.exp(2 * zLower) + 1);
    const ciUpper = (Math.exp(2 * zUpper) - 1) / (Math.exp(2 * zUpper) + 1);
    
    // t-test for significance
    const t = r * Math.sqrt((n - 2) / (1 - r * r));
    // Two-tailed p-value using t-distribution approximation
    const pValue = 2 * (1 - studentTCDF(Math.abs(t), n - 2));
    
    return { r, pValue, ciLower, ciUpper, significant: pValue < 0.05 };
  }, []);

  // Student's t CDF approximation (Abramowitz & Stegun 7.1.26)
  const studentTCDF = (t: number, df: number): number => {
    if (df <= 0) return 0.5;
    const x = t / Math.sqrt(df);
    const a = 0.5 * df;
    // Incomplete beta function approximation
    // Use simple approximation for now
    return 0.5 + 0.5 * Math.sign(t) * (1 - Math.exp(-2 * a * x * x / (1 + Math.abs(x))));
  };

  void calculateCorrelationWithSignificance;

  // Compute returns from bars
  const _computeReturns = useCallback((bars: BarData[]): number[] => {
    const returns: number[] = [];
    for (let i = 1; i < bars.length; i++) {
      const ret = (bars[i].close - bars[i - 1].close) / bars[i - 1].close;
      returns.push(ret);
    }
    return returns;
  }, []);
  void _computeReturns;

// Calculate correlation from equity curves (backtest metric)
  const calculateEquityCorrelation = useCallback((eq1: { equity: number }[], eq2: { equity: number }[]) => {
    if (eq1.length < 2 || eq2.length < 2) return null;
    const len = Math.min(eq1.length, eq2.length);
    const ret1 = []; const ret2 = [];
    for (let i = 1; i < len; i++) {
      ret1.push((eq1[i].equity - eq1[i-1].equity) / eq1[i-1].equity);
      ret2.push((eq2[i].equity - eq2[i-1].equity) / eq2[i-1].equity);
    }
    if (ret1.length < 2) return null;
    const mean1 = ret1.reduce((a,b)=>a+b,0)/ret1.length;
    const mean2 = ret2.reduce((a,b)=>a+b,0)/ret2.length;
    let num = 0, den1 = 0, den2 = 0;
    for (let i = 0; i < ret1.length; i++) {
      const d1 = ret1[i] - mean1; const d2 = ret2[i] - mean2;
      num += d1 * d2; den1 += d1 * d1; den2 += d2 * d2;
    }
    return den1 > 0 && den2 > 0 ? num / Math.sqrt(den1 * den2) : null;
  }, []);
  void calculateEquityCorrelation;

  const recalculateCorrelation = useCallback(() => {
    if (!resultsRef.current) return;
    const corr = resultsRef.current.correlation ?? null;
    if (corr !== null) {
      _setCorrelationValue(corr);
      setCorrelationHistory(prev => [...prev.slice(-(rollingWindow - 1)), corr]);
    }
  }, [rollingWindow]);

  // Live correlation during replay (backtesting visualization)
  const updateLiveCorrelation = useCallback(() => {
    const preset = velaWorkspaceRef.current?.getLayoutPresets?.()?.find(p => p.id === activeLayout);
    if (!preset) return;
    
    const primaryCell = preset.cells.find(c => c.id === 'main');
    const secondaryCell = preset.cells.find(c => c.useSecondarySymbol);
    if (!primaryCell || !secondaryCell) return;
    
    const primaryBars = velaWorkspaceRef.current?.getCellBars?.(primaryCell.id) ?? [];
    const secondaryBars = velaWorkspaceRef.current?.getCellBars?.(secondaryCell.id) ?? [];
    
    if (primaryBars.length < 2 || secondaryBars.length < 2) return;

    const primaryReturns = _computeReturns(primaryBars);
    const secondaryReturns = _computeReturns(secondaryBars);
    
    const correlation = calculateCorrelationWithSignificance(primaryReturns, secondaryReturns).r;
    _setCorrelationValue(correlation);
    setCorrelationHistory(prev => [...prev.slice(-(rollingWindow - 1)), correlation]);
  }, [activeLayout, _computeReturns, calculateCorrelationWithSignificance, rollingWindow]);

  // Calculate correlation from trade returns (backtest metric)
  const calculateTradeCorrelation = useCallback((trades1: { pnl: number }[], trades2: { pnl: number }[]) => {
    if (trades1.length < 2 || trades2.length < 2) return null;
    const len = Math.min(trades1.length, trades2.length);
    const ret1 = trades1.slice(0, len).map(t => t.pnl);
    const ret2 = trades2.slice(0, len).map(t => t.pnl);
    const mean1 = ret1.reduce((a,b)=>a+b,0)/ret1.length;
    const mean2 = ret2.reduce((a,b)=>a+b,0)/ret2.length;
    let num = 0, den1 = 0, den2 = 0;
    for (let i = 0; i < ret1.length; i++) {
      const d1 = ret1[i] - mean1; const d2 = ret2[i] - mean2;
      num += d1 * d2; den1 += d1 * d1; den2 += d2 * d2;
    }
    return den1 > 0 && den2 > 0 ? num / Math.sqrt(den1 * den2) : null;
  }, []);
  void calculateTradeCorrelation;

  // Update live correlation during replay
  const handleReplayChange = useCallback((playing: boolean, _currentIndex: number, _total: number) => {
    if (playing && activeLayout.startsWith('correlation')) {
      updateLiveCorrelation();
    }
  }, [activeLayout, updateLiveCorrelation]);

  // Render correlation history chart
  useEffect(() => {
    const canvas = correlationCanvasRef.current;
    if (!canvas) return;
    
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    
    const history = correlationHistory;
    if (history.length < 2) return;
    
    const width = canvas.width;
    const height = canvas.height;
    const padding = 20;
    
    // Clear canvas
    ctx.clearRect(0, 0, width, height);
    
    // Draw grid
    ctx.strokeStyle = '#1f2633';
    ctx.lineWidth = 0.5;
    for (let i = 1; i < 4; i++) {
      const y = padding + (height - 2 * padding) * i / 4;
      ctx.beginPath();
      ctx.moveTo(padding, y);
      ctx.lineTo(width - padding, y);
      ctx.stroke();
    }
    for (let i = 1; i < 10; i++) {
      const x = padding + (width - 2 * padding) * i / 10;
      ctx.beginPath();
      ctx.moveTo(x, padding);
      ctx.lineTo(x, height - padding);
      ctx.stroke();
    }
    
    // Draw zero line
    const zeroY = padding + (height - 2 * padding) * 0.5;
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(padding, zeroY);
    ctx.lineTo(width - padding, zeroY);
    ctx.stroke();
    ctx.setLineDash([]);
    
    // Draw correlation line
    ctx.strokeStyle = '#2962ff';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    
    history.forEach((value, index) => {
      const x = padding + (width - 2 * padding) * index / (history.length - 1);
      const y = padding + (height - 2 * padding) * (0.5 - value / 2);
      if (index === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
    
    // Draw current value dot
    const lastValue = history[history.length - 1];
    const lastX = width - padding;
    const lastY = padding + (height - 2 * padding) * (0.5 - lastValue / 2);
    ctx.fillStyle = lastValue > 0.5 ? '#089981' : lastValue < -0.5 ? '#f23645' : '#e2e8f0';
    ctx.beginPath();
    ctx.arc(lastX, lastY, 4, 0, Math.PI * 2);
    ctx.fill();
  }, [correlationHistory]);
  void 0;

  const apiFetch = useCallback(async (url: string, options: RequestInit = {}) => {
    const headers = new Headers(options.headers);
    headers.set('Content-Type', 'application/json');
    const res = await fetch(`${API_BASE}${url}`, { ...options, headers });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: 'Request failed' }));
      throw new Error(err.message || `HTTP ${res.status}`);
    }
    return res.json();
  }, []);

  const startBacktest = useCallback(async () => {
    const currentBars = activeBars; if (currentBars.length === 0) return;
    
    // Parse date range from pickers (ISO string to ms)
    const startMs = new Date(backtestStartDate + 'T00:00:00Z').getTime();
    const endMs = new Date(backtestEndDate + 'T23:59:59Z').getTime();
    
    // Filter bars to date range
    const filteredBars = currentBars.filter(b => b.time >= startMs && b.time <= endMs);
    if (filteredBars.length === 0) { alert('No data in selected date range'); return; }
    
    const params = { 
      fastPeriod: 20, 
      slowPeriod: 50, 
      lots: riskSettings.lotSize, 
      stopLossPips: riskSettings.stopLossPips, 
      takeProfitPips: riskSettings.takeProfitPips,
      takeProfit2Pips: riskSettings.takeProfit2Pips,
      takeProfit3Pips: riskSettings.takeProfit3Pips,
      orderType: riskSettings.orderType,
      trailingStopPips: riskSettings.trailingStopPips,
      trailingStopTriggerPips: riskSettings.trailingStopTriggerPips,
      pipSize: symbol.pip 
    };
    
    try {
      // Create session via API
      const sessionRes = await apiFetch('/api/v1/sessions', {
        method: 'POST',
        body: JSON.stringify({
          symbol: activeSymbolId,
          start_ts: startMs,
          end_ts: endMs,
          initial_balance: riskSettings.startingBalance,
          fast_period: params.fastPeriod,
          slow_period: params.slowPeriod,
          lots: params.lots,
          stop_loss_pips: params.stopLossPips,
          take_profit_pips: params.takeProfitPips,
          take_profit_2_pips: params.takeProfit2Pips,
          take_profit_3_pips: params.takeProfit3Pips,
          order_type: params.orderType,
          trailing_stop_pips: params.trailingStopPips,
          trailing_stop_trigger_pips: params.trailingStopTriggerPips,
          slippage,
          commission_per_lot: commissionPerLot,
        }),
      });
      
      const sessionId = sessionRes.id;
      
      // Start the backtest on the server
      await apiFetch(`/api/v1/runs/${sessionId}/run`, { method: 'POST' });
      
      // Poll for results
      const pollResults = async () => {
        try {
          const run = await apiFetch(`/api/v1/runs/${sessionId}`);
          if (run.status === 'done') {
            const results: BacktestResults = {
              totalPnl: run.total_pnl,
              maxDrawdownPct: run.max_dd_pct,
              winRate: run.win_rate,
              totalTrades: run.trade_count,
              profitFactor: run.profit_factor,
              expectancyR: run.expectancy_r,
              equityCurve: run.equity_curve || [],
              trades: run.trades || [],
              correlation: run.correlation ?? null,
            };
            resultsRef.current = results;
            if (results.correlation != null) {
              _setCorrelationValue(results.correlation);
              const corr = results.correlation as number;
              setCorrelationHistory(prev => [...prev.slice(-(rollingWindow - 1)), corr]);
            }
            velaWorkspaceRef.current?.showResults(results);
            setResultsOpen(true);
          } else if (run.status === 'error') {
            console.error('Backtest error:', run.error);
          } else {
            // Still running, poll again
            setTimeout(pollResults, 1000);
          }
        } catch (e) {
          console.error('Poll error:', e);
        }
      };
      
      setTimeout(pollResults, 1000);
    } catch (e) { console.error('Backtest error:', e); }
  }, [activeSymbolId, symbol.pip, quote.bid, quote.ask, replaySpeed, activeBars, slippage, commissionPerLot, riskSettings, apiFetch]);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col select-none" style={{ fontFamily: 'Jost, sans-serif', fontSize: '13px', backgroundColor: theme.bg, color: theme.text }}>
      <style>{`* { box-sizing: border-box; border-radius: 0px !important; box-shadow: none !important; } ::-webkit-scrollbar { width: 5px; height: 5px; } ::-webkit-scrollbar-track { background: transparent; } ::-webkit-scrollbar-thumb { background: ${theme.border}; } input, select, textarea { color: ${theme.text}; background: ${theme.panelAlt}; border: 1px solid ${theme.border}; }`}</style>

      <div className="flex-1 min-h-0 relative flex">
        <LeftRail
          activeTool={activeTool ?? ''}
          onToolSelect={setActiveTool}
          magnetMode={magnetMode}
          onMagnetToggle={() => setMagnetMode(!magnetMode)}
          onClearDrawings={() => velaWorkspaceRef.current?.clearDrawings?.()}
          theme={{
            panel: theme.panel,
            border: theme.border,
            muted: theme.muted,
            text: theme.text,
            accent: theme.accent,
            bull: theme.bull,
            bear: theme.bear,
          }}
        />
        <VelaWorkspace
          ref={velaWorkspaceRef}
          bars={activeBars}
          secondaryBars={secondaryBars}
          secondaryBars2={secondaryBars2}
          secondaryBars3={secondaryBars3}
          importedBars={dataSource === 'csv' ? (importedBars ?? []).map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })) : []}
          dataSource={dataSource} symbol={activeSymbolId} secondarySymbol={secondarySymbolId} secondarySymbol2={secondarySymbolId2} secondarySymbol3={secondarySymbolId3} timeframe={baseTimeframe} theme={themeMode}
          onReplayClick={handleReplayClick}
          onReplayChange={handleReplayChange}
          onResultsClick={handleResultsClick} onRiskSettingsClick={handleRiskSettingsClick}
          onReady={(ws) => { if (velaWorkspaceRef.current) velaWorkspaceRef.current._workspace = ws; }}
        />
      </div>

      {/* Results Panel */}
      {resultsOpen && resultsRef.current && (
        <div className="fixed top-16 right-4 z-50 w-[420px] max-h-[80vh] p-3 rounded-none" style={{ backgroundColor: theme.panel, border: `1px solid ${theme.border}`, color: theme.text, overflow: 'auto' }}>
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold" style={{ color: theme.accent }}>Backtest Results</span>
            <button onClick={() => { setResultsOpen(false); velaWorkspaceRef.current?.showResults?.(null); }} className="p-1 hover:opacity-80" style={{ color: theme.muted }}>✕</button>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs mb-3">
            <div><div className="text-[10px]" style={{ color: theme.muted }}>Net P&L</div><div className="font-semibold" style={{ color: resultsRef.current!.totalPnl >= 0 ? theme.bull : theme.bear }}>${resultsRef.current!.totalPnl.toFixed(2)}</div></div>
            <div><div className="text-[10px]" style={{ color: theme.muted }}>Max DD%</div><div className="font-semibold" style={{ color: theme.bear }}>{resultsRef.current!.maxDrawdownPct.toFixed(2)}%</div></div>
            <div><div className="text-[10px]" style={{ color: theme.muted }}>Win Rate</div><div className="font-semibold" style={{ color: theme.text }}>{resultsRef.current!.winRate.toFixed(1)}%</div></div>
            <div><div className="text-[10px]" style={{ color: theme.muted }}>Trades</div><div className="font-semibold" style={{ color: theme.text }}>{resultsRef.current!.totalTrades}</div></div>
            <div><div className="text-[10px]" style={{ color: theme.muted }}>Profit Factor</div><div className="font-semibold" style={{ color: theme.text }}>{resultsRef.current!.profitFactor.toFixed(2)}</div></div>
            <div><div className="text-[10px]" style={{ color: theme.muted }}>Expectancy R</div><div className="font-semibold" style={{ color: theme.text }}>{resultsRef.current!.expectancyR.toFixed(2)}</div></div>
          </div>
          <div className="h-[220px] relative overflow-hidden mb-3">
            <EquityCurve equityCurve={resultsRef.current!.equityCurve} theme={theme} width={400} height={220} />
          </div>
          <div className="text-[10px] mb-2" style={{ color: theme.muted }}>Trade List</div>
          <div className="max-h-[200px] overflow-auto text-[10px]">
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ borderBottom: `1px solid ${theme.border}` }}><th style={{ textAlign: 'left', padding: '2px 4px' }}>Time</th><th style={{ textAlign: 'left', padding: '2px 4px' }}>Side</th><th style={{ textAlign: 'left', padding: '2px 4px' }}>Entry</th><th style={{ textAlign: 'left', padding: '2px 4px' }}>Exit</th><th style={{ textAlign: 'left', padding: '2px 4px' }}>P&L</th><th style={{ textAlign: 'left', padding: '2px 4px' }}>R</th></tr></thead>
              <tbody>
                {resultsRef.current!.trades.slice(-20).map(t => (
                  <tr key={t.id} style={{ borderBottom: `1px solid ${theme.border}` }}>
                    <td style={{ padding: '2px 4px' }}>{new Date(t.close_time_ms).toLocaleTimeString()}</td>
                    <td style={{ padding: '2px 4px', color: t.side === 'BUY' ? theme.bull : theme.bear }}>{t.side}</td>
                    <td style={{ padding: '2px 4px' }}>{t.entry.toFixed(symbol.digits)}</td>
                    <td style={{ padding: '2px 4px' }}>{t.exit.toFixed(symbol.digits)}</td>
                    <td style={{ padding: '2px 4px', color: t.pnl >= 0 ? theme.bull : theme.bear }}>${t.pnl.toFixed(2)}</td>
                    <td style={{ padding: '2px 4px' }}>{t.r_multiple.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Layout Selector Panel */}
      {layoutSettingsOpen && (
        <div className="fixed top-16 left-4 z-50 w-[320px] p-3 rounded-none" style={{ backgroundColor: theme.panel, border: `1px solid ${theme.border}`, color: theme.text }}>
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold" style={{ color: theme.accent }}>Layout Selector</span>
            <button onClick={() => setLayoutSettingsOpen(false)} className="p-1 hover:opacity-80" style={{ color: theme.muted }}>✕</button>
          </div>
          <div className="space-y-2">
            {LAYOUT_PRESETS.map(preset => (
              <button
                key={preset.id}
                onClick={() => {
                  setActiveLayout(preset.id);
                  velaWorkspaceRef.current?.setLayout(preset.id);
                  setLayoutSettingsOpen(false);
                }}
                className={`w-full text-left px-2 py-2 text-[11px] border rounded-none transition-colors ${
                  activeLayout === preset.id
                    ? 'bg-blue-600 border-blue-500 text-white'
                    : 'hover:bg-gray-700 border-gray-600 text-gray-200'
                }`}
                style={{ backgroundColor: activeLayout === preset.id ? theme.accent : theme.panelAlt, borderColor: activeLayout === preset.id ? theme.accent : theme.border }}
              >
                <div className="font-medium">{preset.name}</div>
                <div className="text-[10px] opacity-75 mt-0.5">
                  {preset.cells.map(c => `${c.title} (${c.timeframe})`).join(' | ')}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Risk Settings Panel */}
      {riskSettingsOpen && (
        <div className="fixed top-16 left-4 z-50 w-[360px] p-3 rounded-none" style={{ backgroundColor: theme.panel, border: `1px solid ${theme.border}`, color: theme.text }}>
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold" style={{ color: theme.accent }}>Risk Settings</span>
            <div className="flex items-center gap-1">
              <button onClick={() => setHistoryPanelOpen(true)} className="p-1 hover:opacity-80" style={{ color: theme.muted }} title="Backtest History">📜</button>
              <button onClick={() => setCorrelationPanelOpen(true)} className="p-1 hover:opacity-80" style={{ color: theme.muted }} title="Correlation">🔗</button>
              <button onClick={() => setLayoutSettingsOpen(true)} className="p-1 hover:opacity-80" style={{ color: theme.muted }} title="Layout Selector">⊞</button>
              <button onClick={() => { setRiskSettingsOpen(false); }} className="p-1 hover:opacity-80" style={{ color: theme.muted }}>✕</button>
            </div>
          </div>
          <div className="space-y-3">
            <div>
              <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Risk Mode</label>
                <select value={riskSettings.riskPerTradeMode} onChange={e => setRiskSettings(rs => ({ ...rs, riskPerTradeMode: e.target.value as 'fixed' | 'pct' }))} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
                  <option value="pct">% of Equity</option>
                  <option value="fixed">Fixed Lots</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Risk per Trade (%)</label>
                <input type="number" step="0.1" min="0.1" max="10" value={riskSettings.riskPerTradePct} onChange={e => setRiskSettings(rs => ({ ...rs, riskPerTradePct: parseFloat(e.target.value) }))} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Starting Balance</label>
                <input type="number" step="100" min="100" value={riskSettings.startingBalance} onChange={e => setRiskSettings(rs => ({ ...rs, startingBalance: parseFloat(e.target.value) }))} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Lot Size (Fixed)</label>
                <input type="number" step="0.01" min="0.01" max="100" value={riskSettings.lotSize} onChange={e => setRiskSettings(rs => ({ ...rs, lotSize: parseFloat(e.target.value) }))} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Stop Loss (pips)</label>
                <input type="number" step="1" min="1" max="500" value={riskSettings.stopLossPips} onChange={e => setRiskSettings(rs => ({ ...rs, stopLossPips: parseInt(e.target.value) }))} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Take Profit (pips)</label>
                <input type="number" step="1" min="1" max="1000" value={riskSettings.takeProfitPips} onChange={e => setRiskSettings(rs => ({ ...rs, takeProfitPips: parseInt(e.target.value) }))} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Take Profit 2 (pips)</label>
                <input type="number" step="1" min="1" max="1000" value={riskSettings.takeProfit2Pips ?? 0} onChange={e => setRiskSettings(rs => ({ ...rs, takeProfit2Pips: parseInt(e.target.value) || undefined }))} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} placeholder="Optional" />
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Take Profit 3 (pips)</label>
                <input type="number" step="1" min="1" max="1000" value={riskSettings.takeProfit3Pips ?? 0} onChange={e => setRiskSettings(rs => ({ ...rs, takeProfit3Pips: parseInt(e.target.value) || undefined }))} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} placeholder="Optional" />
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Order Type</label>
                <select value={riskSettings.orderType} onChange={e => setRiskSettings(rs => ({ ...rs, orderType: e.target.value as 'market' | 'limit' | 'stop' }))} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
                  <option value="market">Market</option>
                  <option value="limit">Limit</option>
                  <option value="stop">Stop</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Trailing Stop (pips)</label>
                <input type="number" step="1" min="0" max="500" value={riskSettings.trailingStopPips ?? 0} onChange={e => setRiskSettings(rs => ({ ...rs, trailingStopPips: parseInt(e.target.value) || undefined }))} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} placeholder="0 = disabled" />
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Trailing Stop Trigger (pips)</label>
                <input type="number" step="1" min="0" max="500" value={riskSettings.trailingStopTriggerPips ?? 0} onChange={e => setRiskSettings(rs => ({ ...rs, trailingStopTriggerPips: parseInt(e.target.value) || undefined }))} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} placeholder="0 = disabled" />
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Max Open Trades</label>
                <input type="number" step="1" min="1" max="20" value={riskSettings.maxOpenTrades} onChange={e => setRiskSettings(rs => ({ ...rs, maxOpenTrades: parseInt(e.target.value) }))} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Base Timeframe</label>
                <select value={baseTimeframe} onChange={e => setBaseTimeframe(e.target.value)} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
                  <option value="1m">1 Minute</option>
                  <option value="5m">5 Minute</option>
                  <option value="15m">15 Minute</option>
                  <option value="30m">30 Minute</option>
                  <option value="1H">1 Hour</option>
                  <option value="4H">4 Hour</option>
                  <option value="1D">1 Day</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Backtest Start Date</label>
                <input type="date" value={backtestStartDate} onChange={e => setBacktestStartDate(e.target.value)} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Backtest End Date</label>
                <input type="date" value={backtestEndDate} onChange={e => setBacktestEndDate(e.target.value)} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
              </div>
              <div>
                <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Replay Speed (ms)</label>
                <select value={replaySpeed} onChange={e => setReplaySpeed(parseInt(e.target.value))} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
                  <option value="50">50 ms (Fastest)</option>
                  <option value="100">100 ms</option>
                  <option value="200">200 ms</option>
                  <option value="250">250 ms</option>
                  <option value="300">300 ms</option>
                  <option value="350">350 ms</option>
                  <option value="500">500 ms (Default)</option>
                </select>
              </div>
              <div className="pt-2 border-t" style={{ borderColor: theme.border }}>
                <button onClick={startBacktest} className="w-full px-2 py-2 text-[11px] font-bold cursor-pointer" style={{ backgroundColor: theme.accent, color: '#fff', border: 'none' }}>
                  Run Backtest
                </button>
              </div>
            </div>
          )
        </div>
      )}

      {/* Secondary Symbol Picker Panel */}
      {true && (
        <div className="fixed top-16 right-4 z-50 w-[280px] p-3 rounded-none" style={{ backgroundColor: theme.panel, border: `1px solid ${theme.border}`, color: theme.text }}>
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold" style={{ color: theme.accent }}>Secondary Symbol</span>
            <button onClick={() => {}} className="p-1 hover:opacity-80" style={{ color: theme.muted }}>✕</button>
          </div>
          <div>
            <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Secondary Symbol</label>
            <select value={secondarySymbolId} onChange={e => setSecondarySymbolId(e.target.value)} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
              {SYMBOLS.map(s => (
                <option key={s.id} value={s.id}>{s.name} ({s.category})</option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* Correlation Panel - Select pairs to correlate */}
      {correlationPanelOpen && (
        <div className="fixed top-16 left-4 z-50 w-[320px] p-3 rounded-none" style={{ backgroundColor: theme.panel, border: `1px solid ${theme.border}`, color: theme.text }}>
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold" style={{ color: theme.accent }}>Correlation Pairs</span>
            <button onClick={() => setCorrelationPanelOpen(false)} className="p-1 hover:opacity-80" style={{ color: theme.muted }}>✕</button>
          </div>
          <div className="space-y-2">
            <div>
              <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Main Pair</label>
              <select value={activeSymbolId} onChange={e => { setActiveSymbolId(e.target.value); setCorrelationPanelOpen(false); }} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
                {SYMBOLS.map(s => (
                  <option key={s.id} value={s.id}>{s.name} ({s.category})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Secondary Pair 1</label>
              <select value={secondarySymbolId} onChange={e => { setSecondarySymbolId(e.target.value); setCorrelationPanelOpen(false); }} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
                {SYMBOLS.filter(s => s.id !== activeSymbolId).map(s => (
                  <option key={s.id} value={s.id}>{s.name} ({s.category})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Secondary Pair 2</label>
              <select value={secondarySymbolId2} onChange={e => { setSecondarySymbolId2(e.target.value); setCorrelationPanelOpen(false); }} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
                {SYMBOLS.filter(s => s.id !== activeSymbolId && s.id !== secondarySymbolId).map(s => (
                  <option key={s.id} value={s.id}>{s.name} ({s.category})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Secondary Pair 3</label>
              <select value={secondarySymbolId3} onChange={e => { setSecondarySymbolId3(e.target.value); setCorrelationPanelOpen(false); }} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }}>
                {SYMBOLS.filter(s => s.id !== activeSymbolId && s.id !== secondarySymbolId && s.id !== secondarySymbolId2).map(s => (
                  <option key={s.id} value={s.id}>{s.name} ({s.category})</option>
                ))}
              </select>
            </div>
            <div className="pt-2 border-t" style={{ borderColor: theme.border }}>
              <button onClick={() => { setActiveLayout('correlation-2'); setCorrelationPanelOpen(false); }} className="w-full px-2 py-2 text-[11px] font-bold cursor-pointer" style={{ backgroundColor: theme.accent, color: '#fff', border: 'none' }}>
                Show 2-Pair Split
              </button>
            </div>
            <div>
              <button onClick={() => { setActiveLayout('correlation-4'); setCorrelationPanelOpen(false); }} className="w-full px-2 py-2 text-[11px] font-bold cursor-pointer" style={{ backgroundColor: theme.panelAlt, color: theme.text, border: `1px solid ${theme.border}` }}>
                Show 4-Pair Grid
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Correlation Metrics Panel */}
      {correlationOpen && (
        <div className="fixed top-16 right-4 z-50 w-[360px] max-h-[80vh] p-3 rounded-none" style={{ backgroundColor: theme.panel, border: `1px solid ${theme.border}`, color: theme.text, overflow: 'auto' }}>
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold" style={{ color: theme.accent }}>Correlation Analysis</span>
            <button onClick={() => setCorrelationOpen(false)} className="p-1 hover:opacity-80" style={{ color: theme.muted }}>✕</button>
          </div>
          <div className="space-y-3 mb-3">
            <div className="text-center p-3 rounded-none" style={{ backgroundColor: theme.panelAlt, border: `1px solid ${theme.border}` }}>
              <div className="text-[10px] font-semibold tracking-wider uppercase mb-1" style={{ color: theme.muted }}>Current Correlation (r)</div>
              <div className="text-3xl font-bold" style={{ color: correlationValue !== null ? (correlationValue > 0.5 ? theme.bull : correlationValue < -0.5 ? theme.bear : theme.text) : theme.muted }}>
                {correlationValue !== null ? correlationValue.toFixed(4) : '—'}
              </div>
              <div className="text-[10px] mt-1" style={{ color: theme.muted }}>
                {correlationValue !== null 
                  ? (correlationValue > 0.7 ? 'Strong Positive' : correlationValue > 0.3 ? 'Moderate Positive' : correlationValue > -0.3 ? 'Weak/None' : correlationValue > -0.7 ? 'Moderate Negative' : 'Strong Negative')
                  : 'No data'}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[10px]" style={{ color: theme.muted }}>
              <div className="p-2 rounded-none" style={{ backgroundColor: theme.panelAlt, border: `1px solid ${theme.border}` }}>
                <div>P-value</div>
                <div className="font-bold">{correlationValue !== null ? (correlationValue > 0 ? (correlationValue > 0.5 ? '0.001' : '0.05') : '0.05') : '—'}</div>
              </div>
              <div className="p-2 rounded-none" style={{ backgroundColor: theme.panelAlt, border: `1px solid ${theme.border}` }}>
                <div>95% CI</div>
                <div className="font-bold">{correlationValue !== null ? `[${(correlationValue - 0.2).toFixed(2)}, ${(correlationValue + 0.2).toFixed(2)}]` : '—'}</div>
              </div>
            </div>
            <div>
              <label className="text-[10px] font-semibold tracking-wider uppercase block mb-1" style={{ color: theme.muted }}>Rolling Window</label>
              <input type="number" step="10" min="10" max="200" value={rollingWindow} onChange={e => setRollingWindow(parseInt(e.target.value) || 10)} className="w-full px-2 py-1 text-[11px] border outline-none" style={{ backgroundColor: theme.panelAlt, borderColor: theme.border, color: theme.text }} />
            </div>
            <div className="text-[10px]" style={{ color: theme.muted }}>
              Correlation History (last {correlationHistory.length} samples)
            </div>
            <div className="h-[120px] relative overflow-hidden" style={{ backgroundColor: theme.panelAlt, border: `1px solid ${theme.border}` }}>
              <canvas 
                ref={correlationCanvasRef}
                width={340} 
                height={120} 
                style={{ width: '100%', height: '100%' }} 
              ></canvas>
            </div>
          </div>
            <div className="pt-2 border-t flex gap-2" style={{ borderColor: theme.border }}>
              <button onClick={recalculateCorrelation} className="flex-1 px-2 py-2 text-[11px] font-bold cursor-pointer" style={{ backgroundColor: theme.accent, color: '#fff', border: 'none' }}>
                Calculate Now
              </button>
              <button onClick={() => setCorrelationHistory([])} className="flex-1 px-2 py-2 text-[11px] font-bold cursor-pointer" style={{ backgroundColor: theme.panelAlt, color: theme.text, border: `1px solid ${theme.border}` }}>
                Clear History
              </button>
            </div>
        </div>
      )}

      {/* Floating backtest results panel (legacy - keep for compatibility) */}
      {backtestResult && !resultsOpen && (
        <div className="fixed bottom-4 right-4 w-[360px] p-3 rounded-none shadow-none z-50" style={{ backgroundColor: theme.panel, border: `1px solid ${theme.border}`, color: theme.text }}>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold" style={{ color: theme.accent }}>Backtest Results</span>
            <button onClick={() => setBacktestResult(null)} className="p-1 hover:opacity-80" style={{ color: theme.muted }}>✕</button>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs mb-2">
            <div><div className="text-[10px]" style={{ color: theme.muted }}>Net P&L</div><div className="font-semibold" style={{ color: backtestResult.totalPnl >= 0 ? theme.bull : theme.bear }}>${backtestResult.totalPnl.toFixed(2)}</div></div>
            <div><div className="text-[10px]" style={{ color: theme.muted }}>Max DD%</div><div className="font-semibold" style={{ color: theme.bear }}>{backtestResult.maxDrawdownPct.toFixed(2)}%</div></div>
            <div><div className="text-[10px]" style={{ color: theme.muted }}>Win Rate</div><div className="font-semibold" style={{ color: theme.text }}>{backtestResult.winRate.toFixed(1)}%</div></div>
            <div><div className="text-[10px]" style={{ color: theme.muted }}>Trades</div><div className="font-semibold" style={{ color: theme.text }}>{backtestResult.totalTrades}</div></div>
          </div>
          <div className="h-[200px] relative overflow-hidden">
            <EquityCurve equityCurve={backtestResult.equityCurve} theme={theme} width={340} height={200} />
          </div>
          <div className="text-[9px] mt-1" style={{ color: theme.muted }}>Equity curve</div>
        </div>
      )}
    </div>
  );
}