import { useEffect, useRef, useState, useImperativeHandle, forwardRef, useCallback } from 'react';
import { VelaWorkspace as VelaWorkspaceClass, type VelaWorkspaceOptions } from '@luxalgo/vela/workspace';
import { DARK_THEME, LIGHT_THEME, registerWidgetAction } from '@luxalgo/vela';
import { getImpactColor } from '../data/news';
import type { BarData, NewsEventData } from './chartTypes';

interface CellConfig {
  id: string;
  timeframe: string;
  title?: string;
  symbol?: string;
  useSecondarySymbol?: boolean;
  secondarySymbolIndex?: number; // 0 = first secondary, 1 = second, 2 = third
}

interface LayoutPreset {
  id: string;
  name: string;
  cells: CellConfig[];
  layout: string;
}

const LAYOUT_PRESETS: LayoutPreset[] = [
  { id: 'single', name: 'Single Chart', layout: '1', cells: [{ id: 'main', timeframe: '1H', title: 'Main' }] },
  { id: '2x2', name: '2×2 Grid (4H/30m/15m/5m)', layout: '2x2', cells: [
    { id: 'main', timeframe: '4H', title: '4H' },
    { id: 'cell2', timeframe: '30m', title: '30m' },
    { id: 'cell3', timeframe: '15m', title: '15m' },
    { id: 'cell4', timeframe: '5m', title: '5m' },
  ]},
  { id: '1x3', name: '1×3 Vertical (4H/1H/15m)', layout: '1x3', cells: [
    { id: 'main', timeframe: '4H', title: '4H' },
    { id: 'cell2', timeframe: '1H', title: '1H' },
    { id: 'cell3', timeframe: '15m', title: '15m' },
  ]},
  { id: '2x1', name: '2×1 Horizontal (1H/15m)', layout: '2x1', cells: [
    { id: 'main', timeframe: '1H', title: '1H' },
    { id: 'cell2', timeframe: '15m', title: '15m' },
  ]},
  { id: '3x1', name: '3×1 Horizontal (4H/1H/15m)', layout: '3x1', cells: [
    { id: 'main', timeframe: '4H', title: '4H' },
    { id: 'cell2', timeframe: '1H', title: '1H' },
    { id: 'cell3', timeframe: '15m', title: '15m' },
  ]},
  { id: '4', name: '4 Vertical (4H/1H/15m/5m)', layout: '4', cells: [
    { id: 'main', timeframe: '4H', title: '4H' },
    { id: 'cell2', timeframe: '1H', title: '1H' },
    { id: 'cell3', timeframe: '15m', title: '15m' },
    { id: 'cell4', timeframe: '5m', title: '5m' },
  ]},
  { id: 'correlation-2', name: 'Correlation 2-Pair (Same TF)', layout: '2x1', cells: [
    { id: 'main', timeframe: '15m', title: 'Primary', symbol: 'EURUSD' },
    { id: 'cell2', timeframe: '15m', title: 'Secondary', useSecondarySymbol: true },
  ]},
  { id: 'correlation-4', name: 'Correlation 4-Pair Grid', layout: '2x2', cells: [
    { id: 'main', timeframe: '15m', title: 'Pair 1', symbol: 'EURUSD' },
    { id: 'cell2', timeframe: '15m', title: 'Pair 2', useSecondarySymbol: true, secondarySymbolIndex: 0 },
    { id: 'cell3', timeframe: '15m', title: 'Pair 3', useSecondarySymbol: true, secondarySymbolIndex: 1 },
    { id: 'cell4', timeframe: '15m', title: 'Pair 4', useSecondarySymbol: true, secondarySymbolIndex: 2 },
  ]},
];

const TF_MS: Record<string, number> = {
  '1m': 60 * 1000,
  '2m': 2 * 60 * 1000,
  '3m': 3 * 60 * 1000,
  '4m': 4 * 60 * 1000,
  '5m': 5 * 60 * 1000,
  '10m': 10 * 60 * 1000,
  '15m': 15 * 60 * 1000,
  '20m': 20 * 60 * 1000,
  '30m': 30 * 60 * 1000,
  '45m': 45 * 60 * 1000,
  '1H': 60 * 60 * 1000,
  '2H': 2 * 60 * 60 * 1000,
  '3H': 3 * 60 * 60 * 1000,
  '4H': 4 * 60 * 60 * 1000,
  '6H': 6 * 60 * 60 * 1000,
  '8H': 8 * 60 * 60 * 1000,
  '12H': 12 * 60 * 60 * 1000,
  '1D': 24 * 60 * 60 * 1000,
  '2D': 2 * 24 * 60 * 60 * 1000,
  '3D': 3 * 24 * 60 * 60 * 1000,
  '1W': 7 * 24 * 60 * 60 * 1000,
  '2W': 14 * 24 * 60 * 60 * 1000,
  '1M': 30 * 24 * 60 * 60 * 1000,
  '3M': 90 * 24 * 60 * 60 * 1000,
};

function resampleBars(bars: BarData[], baseTf: string, targetTf: string): BarData[] {
  const baseMs = TF_MS[baseTf] ?? 60 * 1000;
  const targetMs = TF_MS[targetTf] ?? 60 * 1000;
  if (targetMs === baseMs) return bars;
  const ratio = targetMs / baseMs;
  
  // Upsampling (target > base): aggregate multiple base bars into one target bar
  if (targetMs > baseMs) {
    if (!Number.isInteger(ratio)) { console.warn(`Cannot resample ${baseTf} to ${targetTf}: non-integer ratio`); return bars; }
    const resampled: BarData[] = [];
    for (let i = 0; i < bars.length; i += ratio) {
      const chunk = bars.slice(i, i + ratio);
      if (chunk.length === 0) continue;
      const first = chunk[0]; const last = chunk[chunk.length - 1];
      let high = -Infinity, low = Infinity, volume = 0;
      for (const bar of chunk) { high = Math.max(high, bar.high); low = Math.min(low, bar.low); volume += bar.volume; }
      resampled.push({ time: first.time, open: first.open, high, low, close: last.close, volume });
    }
    return resampled;
  }
  
  // Downsampling (target < base): subdivide each base bar into target bars
  // This is approximate - we interpolate linearly within the bar
  const invRatio = baseMs / targetMs;
  if (!Number.isInteger(invRatio)) { console.warn(`Cannot resample ${baseTf} to ${targetTf}: non-integer ratio`); return bars; }
  const resampled: BarData[] = [];
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    // Linear interpolation within the bar
    const totalSteps = invRatio;
    for (let step = 0; step < totalSteps; step++) {
      const t = step / totalSteps;
      const nextT = (step + 1) / totalSteps;
      const stepTime = bar.time + step * targetMs;
      // Approximate open/high/low/close for this sub-interval
      const stepOpen = bar.open + (bar.close - bar.open) * t;
      const stepClose = bar.open + (bar.close - bar.open) * nextT;
      const stepHigh = Math.max(stepOpen, stepClose);
      const stepLow = Math.min(stepOpen, stepClose);
      // Add some intra-bar volatility
      const vol = (bar.high - bar.low) / totalSteps;
      resampled.push({ time: stepTime, open: stepOpen, high: stepHigh + vol * 0.1, low: stepLow - vol * 0.1, close: stepClose, volume: bar.volume / totalSteps });
    }
  }
  return resampled;
}

interface VelaWorkspaceHandle {
  getBars: () => BarData[];
  getCellBars: (cellId: string) => BarData[] | null;
  setPriceStyle: (style: string) => void;
  setSymbol: (symbol: string) => void;
  setTimeframe: (timeframe: string) => void;
  setLayout: (layoutId: string) => void;
  getLayout: () => string;
  getLayoutPresets: () => LayoutPreset[];
  showResults: (results: BacktestResults | null) => void;
  showRiskSettings: () => void;
  setNewsEvents: (events: NewsEventData[]) => void;
  setNewsFilter: (impacts: ('High' | 'Medium' | 'Low')[]) => void;
  clearDrawings: () => void;
  replay: {
    play: (fromIndex?: number, intervalMs?: number) => Promise<void>;
    pause: () => void;
    step: () => void;
    stop: () => void;
    isPlaying: () => boolean;
  };
  _workspace: any;
}

interface BacktestResults {
  totalPnl: number;
  maxDrawdownPct: number;
  winRate: number;
  totalTrades: number;
  profitFactor: number;
  expectancyR: number;
  equityCurve: { time_ms: number; equity: number; balance: number; drawdown_pct: number }[];
  trades: { id: string; symbol: string; side: string; entry: number; exit: number; pnl: number; r_multiple: number; close_time_ms: number }[];
  correlation?: number;
}

interface VelaWorkspaceProps {
  bars: BarData[];
  secondaryBars?: BarData[];
  secondaryBars2?: BarData[];
  secondaryBars3?: BarData[];
  importedBars: BarData[];
  dataSource: 'synthetic' | 'csv';
  symbol: string;
  secondarySymbol?: string;
  secondarySymbol2?: string;
  secondarySymbol3?: string;
  timeframe: string;
  theme?: 'dark' | 'light';
  layout?: string;
  onReady?: (workspace: any) => void;
  onReplayChange?: (playing: boolean, currentIndex: number, total: number) => void;
  onReplayClick?: () => void;
  onResultsClick?: (results: BacktestResults | null) => void;
  onRiskSettingsClick?: () => void;
  newsEvents?: NewsEventData[];
}

const VelaWorkspace = forwardRef<VelaWorkspaceHandle, VelaWorkspaceProps>(({
  bars, secondaryBars, secondaryBars2, secondaryBars3, importedBars, dataSource, symbol, secondarySymbol, secondarySymbol2, secondarySymbol3, timeframe: baseTimeframe = '5m',
  theme = 'dark', layout: layoutId = 'single',
  onReady, onReplayChange, onReplayClick, onResultsClick, onRiskSettingsClick,
  newsEvents = [],
}, ref) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<any>(null);
  const [isMounted, setIsMounted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(false);
  const replayListenersRef = useRef<Map<string, { play: any; pause: any; step: any; end: any }>>(new Map());
  const barsToUse = dataSource === 'csv' ? importedBars : bars;
  const onReplayClickRef = useRef(onReplayClick);
  const onResultsClickRef = useRef(onResultsClick);
  const onRiskSettingsClickRef = useRef(onRiskSettingsClick);
  const currentLayoutRef = useRef(layoutId || 'single');
  const cellBarsRef = useRef<Map<string, BarData[]>>(new Map());
  const resultsRef = useRef<BacktestResults | null>(null);
  const riskSettingsOpenRef = useRef(false);
  const newsEventsRef = useRef(newsEvents);
  const newsFilterRef = useRef<('High' | 'Medium' | 'Low')[]>(['High', 'Medium', 'Low']);

  useEffect(() => {
    onReplayClickRef.current = onReplayClick;
    onResultsClickRef.current = onResultsClick;
    onRiskSettingsClickRef.current = onRiskSettingsClick;
  }, [onReplayClick, onResultsClick, onRiskSettingsClick]);

  useEffect(() => {
    newsEventsRef.current = newsEvents;
  }, [newsEvents]);

  const getLayoutPreset = useCallback((id: string): LayoutPreset | undefined => LAYOUT_PRESETS.find(p => p.id === id), []);

  const addNewsMarkersToChart = useCallback((chart: any, events: NewsEventData[]) => {
    try {
      if (chart._newsMarkers) {
        chart._newsMarkers.forEach((marker: any) => {
          try { chart.removeMarker(marker); } catch {}
        });
      }
      chart._newsMarkers = [];

      const filteredEvents = events.filter(e => newsFilterRef.current.includes(e.impact));
      
      filteredEvents.forEach(event => {
        try {
          const marker = chart.addMarker({
            time: event.ts_utc_ms,
            position: 'belowBar',
            color: getImpactColor(event.impact),
            shape: 'flag',
            text: event.impact.charAt(0),
            tooltip: [
              `<strong>${event.title}</strong>`,
              `<span style="color: ${getImpactColor(event.impact)}">Impact: ${event.impact}</span>`,
              `Currency: ${event.currency}`,
              `Time: ${new Date(event.ts_utc_ms).toISOString()}`,
              `Actual: ${event.actual}`,
              `Forecast: ${event.forecast}`,
              `Previous: ${event.previous}`,
              `Source: ${event.source}`
            ].join('<br/>')
          });
          if (marker) chart._newsMarkers.push(marker);
        } catch (e) {
          console.warn('Failed to add news marker:', e);
        }
      });
    } catch (e) {
      console.warn('Error adding news markers:', e);
    }
  }, []);

  const buildCellData = useCallback((): Record<string, any> => {
    const preset = getLayoutPreset(currentLayoutRef.current);
    if (!preset) return { main: { data: [] } };
    const cells: Record<string, any> = {};
    for (const cellConfig of preset.cells) {
      let cellSymbol = symbol;
      let cellBarsSource: BarData[] = barsToUse;
      if (cellConfig.useSecondarySymbol && secondarySymbol) {
        const idx = cellConfig.secondarySymbolIndex ?? 0;
        if (idx === 0 && secondaryBars) {
          cellSymbol = secondarySymbol;
          cellBarsSource = secondaryBars;
        } else if (idx === 1 && secondaryBars2) {
          cellSymbol = secondarySymbol2 || '';
          cellBarsSource = secondaryBars2;
        } else if (idx === 2 && secondaryBars3) {
          cellSymbol = secondarySymbol3 || '';
          cellBarsSource = secondaryBars3;
        } else if (secondaryBars) {
          cellSymbol = secondarySymbol;
          cellBarsSource = secondaryBars;
        }
      } else if (cellConfig.symbol) {
        cellSymbol = cellConfig.symbol;
        // If a specific symbol is configured but it's not primary or secondary, use primary bars
        // In a real app, you'd fetch data for that symbol
      }
      
      let cellBars: BarData[];
      if (cellConfig.timeframe === baseTimeframe) cellBars = cellBarsSource;
      else cellBars = resampleBars(cellBarsSource, baseTimeframe, cellConfig.timeframe);
      cellBarsRef.current.set(cellConfig.id, cellBars);
      cells[cellConfig.id] = {
        symbol: cellSymbol, timeframe: cellConfig.timeframe, priceStyle: 'candles', bars: 500,
        data: cellBars.map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })),
      };
    }
    return cells;
  }, [barsToUse, secondaryBars, secondaryBars2, secondaryBars3, baseTimeframe, symbol, secondarySymbol, secondarySymbol2, secondarySymbol3]);

  const buildWorkspaceOptions = useCallback((): VelaWorkspaceOptions => {
    const preset = getLayoutPreset(currentLayoutRef.current);
    if (!preset) throw new Error(`Unknown layout: ${currentLayoutRef.current}`);
    return {
      layout: preset.layout,
      theme: { ...(theme === 'dark' ? DARK_THEME : LIGHT_THEME), fontFamily: 'Jost, sans-serif' },
      symbol, timeframe: baseTimeframe, priceStyle: 'candles', defaultLanguage: 'en',
      currentPriceLine: true, logScale: false,
      animations: { zoom: true, pan: true, autoscale: true, intro: true },
      glow: 0.3, upColor: '#26a69a', downColor: '#ef5350',
      settings: { hidden: [] }, priceAxis: { ticks: null }, freePan: true,
      maxDevicePixelRatio: 2, webglAntialias: 'auto',
      drawingToolbar: true, indicatorPicker: true, sidebar: true, bottombar: true,
      topbar: {
        left: ['symbol', 'compare', 'timeframes', 'style', 'layout', 'indicators', 'actions', 'undo-redo'],
        right: ['alerts', 'panels', 'screenshot', 'fullscreen'],
      },
      cells: buildCellData(),
    };
  }, [theme, symbol, baseTimeframe, getLayoutPreset]);

  useEffect(() => {
    onReplayClickRef.current = onReplayClick;
    onResultsClickRef.current = onResultsClick;
    onRiskSettingsClickRef.current = onRiskSettingsClick;
  }, [onReplayClick, onResultsClick, onRiskSettingsClick]);

  useImperativeHandle(ref, () => ({
    getBars: () => barsToUse,
    getCellBars: (cellId: string) => cellBarsRef.current.get(cellId) ?? null,
    setPriceStyle: (style: string) => {
      const ws = workspaceRef.current; if (ws) {
        const preset = getLayoutPreset(currentLayoutRef.current);
        for (const c of preset?.cells ?? []) { const cell = ws.cell(c.id); if (cell) cell.setPriceStyle(style); }
      }
    },
    setSymbol: (sym: string) => { const ws = workspaceRef.current; if (ws) { const preset = getLayoutPreset(currentLayoutRef.current); for (const c of preset?.cells ?? []) { const cell = ws.cell(c.id); if (cell) cell.setMarket(sym); } } },
    setTimeframe: (tf: string) => { const ws = workspaceRef.current; if (ws) { const cell = ws.cell('main'); if (cell) cell.setTimeframe(tf); } },
    setLayout: (id: string) => { currentLayoutRef.current = id; if (workspaceRef.current) { workspaceRef.current.destroy(); mountedRef.current = false; initWorkspace(); } },
    getLayout: () => currentLayoutRef.current,
    getLayoutPresets: () => LAYOUT_PRESETS,
    showResults: (results: BacktestResults | null) => { resultsRef.current = results; onResultsClickRef.current?.(results); },
    showRiskSettings: () => { riskSettingsOpenRef.current = true; onRiskSettingsClickRef.current?.(); },
    setNewsEvents: (events: NewsEventData[]) => {
      newsEventsRef.current = events;
      const ws = workspaceRef.current;
      if (ws) {
        const preset = getLayoutPreset(currentLayoutRef.current);
        if (preset) {
          for (const cellConfig of preset.cells) {
            const cell = ws.cell(cellConfig.id);
            if (cell && cell.chart) {
              addNewsMarkersToChart(cell.chart, events);
            }
          }
        }
      }
    },
    setNewsFilter: (impacts: ('High' | 'Medium' | 'Low')[]) => {
      newsFilterRef.current = impacts;
      const ws = workspaceRef.current;
      if (ws) {
        const preset = getLayoutPreset(currentLayoutRef.current);
        if (preset) {
          for (const cellConfig of preset.cells) {
            const cell = ws.cell(cellConfig.id);
            if (cell && cell.chart) {
              addNewsMarkersToChart(cell.chart, newsEventsRef.current);
            }
          }
        }
      }
    },
    replay: {
      play: async (fromTimeMs?: number, intervalMs?: number) => {
        const ws = workspaceRef.current; if (!ws) return;
        const preset = getLayoutPreset(currentLayoutRef.current); if (!preset) return;
        for (const cellConfig of preset.cells) {
          const cell = ws.cell(cellConfig.id); if (!cell) continue;
          const cellBars = cellBarsRef.current.get(cellConfig.id) ?? barsToUse;
          // Find index by timestamp for time-sync across timeframes
          const idx = fromTimeMs != null 
            ? cellBars.findIndex(b => b.time >= fromTimeMs)
            : 0;
          const startTime = cellBars[idx >= 0 ? idx : 0]?.time;
          await cell.chart.replay.start({ from: startTime });
          if (intervalMs != null) cell.chart.replay.play(intervalMs);
        }
      },
      pause: () => { const ws = workspaceRef.current; if (!ws) return; const preset = getLayoutPreset(currentLayoutRef.current); if (!preset) return; for (const c of preset.cells) { const cell = ws.cell(c.id); if (cell) cell.chart.replay.pause(); } },
      step: () => { const ws = workspaceRef.current; if (!ws) return; const preset = getLayoutPreset(currentLayoutRef.current); if (!preset) return; for (const c of preset.cells) { const cell = ws.cell(c.id); if (cell) cell.chart.replay.step(); } },
      stop: () => { const ws = workspaceRef.current; if (!ws) return; const preset = getLayoutPreset(currentLayoutRef.current); if (!preset) return; for (const c of preset.cells) { const cell = ws.cell(c.id); if (cell) cell.chart.replay.stop(); } },
      isPlaying: () => { const ws = workspaceRef.current; if (!ws) return false; const cell = ws.cell('main'); if (cell) return cell.chart.replay.state?.isPlaying ?? false; return false; },
    },
    clearDrawings: () => {
      const ws = workspaceRef.current; if (!ws) return;
      const preset = getLayoutPreset(currentLayoutRef.current); if (!preset) return;
      for (const cellConfig of preset.cells) {
        const cell = ws.cell(cellConfig.id); if (cell && cell.chart) {
          // Vela chart API to clear drawings
          if (typeof cell.chart.clearDrawings === 'function') {
            cell.chart.clearDrawings();
          } else if (typeof cell.chart.removeAllDrawings === 'function') {
            cell.chart.removeAllDrawings();
          } else if (cell.chart.drawingController && typeof cell.chart.drawingController.clear === 'function') {
            cell.chart.drawingController.clear();
          }
        }
      }
    },
    _workspace: null,
  }), [getLayoutPreset, baseTimeframe, symbol, theme, barsToUse, addNewsMarkersToChart]);

  const initWorkspace = useCallback(() => {
    if (mountedRef.current || !containerRef.current) return;
    if (barsToUse.length === 0) return;
    mountedRef.current = true;

    let ws: any = null; let cleanupDone = false;
    let unregisterReplayAction: (() => void) | null = null;
    let unregisterResultsAction: (() => void) | null = null;
    let unregisterRiskAction: (() => void) | null = null;

    const cleanup = () => {
      if (cleanupDone) return; cleanupDone = true;
      unregisterReplayAction?.(); unregisterReplayAction = null;
      unregisterResultsAction?.(); unregisterResultsAction = null;
      unregisterRiskAction?.(); unregisterRiskAction = null;
      const preset = getLayoutPreset(currentLayoutRef.current);
      if (preset && ws) {
        for (const cellConfig of preset.cells) {
          const cell = ws.cell(cellConfig.id);
          if (cell && cell.chart) {
            const listeners = replayListenersRef.current.get(cellConfig.id);
            if (listeners) { const chart = cell.chart; const methods = ['off','removeListener','removeEventListener']; for (const m of methods) { if (typeof chart[m]==='function') { chart[m]('replay:play',listeners.play); chart[m]('replay:pause',listeners.pause); chart[m]('replay:step',listeners.step); chart[m]('replay:end',listeners.end); break; } } }
          }
        }
        replayListenersRef.current.clear();
      }
      if (ws) { ws.destroy(); workspaceRef.current = null; mountedRef.current = false; setIsMounted(false); }
    };

    try {
      const options = buildWorkspaceOptions();

      unregisterReplayAction = registerWidgetAction({ id: 'backtest-replay', target: 'topbar', label: 'Replay', icon: 'replay', align: 'left', order: 200, run: () => onReplayClickRef.current?.() });

      unregisterResultsAction = registerWidgetAction({ id: 'backtest-results', target: 'topbar', label: 'Results', icon: 'chart', align: 'right', order: 10, run: () => onResultsClickRef.current?.(resultsRef.current) });

      unregisterRiskAction = registerWidgetAction({ id: 'backtest-risk', target: 'topbar', label: 'Risk', icon: 'shield', align: 'right', order: 20, run: () => onRiskSettingsClickRef.current?.() });

      ws = new VelaWorkspaceClass(containerRef.current!, options);
      workspaceRef.current = ws; setIsMounted(true);

      const preset = getLayoutPreset(currentLayoutRef.current);
      if (preset) {
        for (const cellConfig of preset.cells) {
          const cell = ws.cell(cellConfig.id); if (!cell) continue;
          const playHandler = () => onReplayChange?.(true, cell.chart.replay.state?.currentIndex ?? 0, cellBarsRef.current.get(cellConfig.id)?.length ?? barsToUse.length);
          const pauseHandler = () => onReplayChange?.(false, cell.chart.replay.state?.currentIndex ?? 0, cellBarsRef.current.get(cellConfig.id)?.length ?? barsToUse.length);
          const stepHandler = () => onReplayChange?.(false, cell.chart.replay.state?.currentIndex ?? 0, cellBarsRef.current.get(cellConfig.id)?.length ?? barsToUse.length);
          const endHandler = () => onReplayChange?.(false, cell.chart.replay.state?.currentIndex ?? 0, cellBarsRef.current.get(cellConfig.id)?.length ?? barsToUse.length);
          replayListenersRef.current.set(cellConfig.id, { play: playHandler, pause: pauseHandler, step: stepHandler, end: endHandler });
          cell.chart.on('replay:play', playHandler); cell.chart.on('replay:pause', pauseHandler);
          cell.chart.on('replay:step', stepHandler); cell.chart.on('replay:end', endHandler);
        }
      }

      // Add initial news markers
      if (newsEvents.length > 0) {
        for (const cellConfig of preset?.cells ?? []) {
          const cell = ws.cell(cellConfig.id);
          if (cell && cell.chart) {
            addNewsMarkersToChart(cell.chart, newsEvents);
          }
        }
      }

      ws.on('state:changed', () => {}); onReady?.(ws);
    } catch (error) { console.error('VelaWorkspace init failed:', error); setError(error instanceof Error ? error.message : 'Unknown error'); setIsMounted(false); }
    return cleanup;
  }, [getLayoutPreset, baseTimeframe, symbol, theme, barsToUse, newsEvents, addNewsMarkersToChart]);

  useEffect(() => { if (mountedRef.current || !containerRef.current) return; if (barsToUse.length === 0) return; initWorkspace(); return () => {}; }, [initWorkspace]);

  useEffect(() => {
    const ws = workspaceRef.current; if (!ws || !isMounted) return;
    const preset = getLayoutPreset(currentLayoutRef.current); if (!preset) return;
    for (const cellConfig of preset.cells) {
      const cell = ws.cell(cellConfig.id); if (!cell) continue;
      let cellBarsSource: BarData[] = barsToUse;
      if (cellConfig.useSecondarySymbol && secondarySymbol) {
        const idx = cellConfig.secondarySymbolIndex ?? 0;
        if (idx === 0 && secondaryBars) cellBarsSource = secondaryBars;
        else if (idx === 1 && secondaryBars2) cellBarsSource = secondaryBars2;
        else if (idx === 2 && secondaryBars3) cellBarsSource = secondaryBars3;
        else if (secondaryBars) cellBarsSource = secondaryBars;
      }
      let cellBars: BarData[] = cellConfig.timeframe === baseTimeframe ? cellBarsSource : resampleBars(cellBarsSource, baseTimeframe, cellConfig.timeframe);
      cellBarsRef.current.set(cellConfig.id, cellBars);
      const chart = cell.chart as any;
      if (chart && typeof chart.setData === 'function') {
        chart.setData({ [cellConfig.id]: cellBars.map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })) });
      }
    }
  }, [barsToUse, secondaryBars, secondaryBars2, secondaryBars3, baseTimeframe, symbol, secondarySymbol, secondarySymbol2, secondarySymbol3, isMounted, getLayoutPreset]);

  return (
    <div ref={containerRef} style={{ width: '100%', height: '100%', minHeight: '600px' }} className="vela-workspace-container">
      {error && <div style={{display:'flex',alignItems:'center',justifyContent:'center',height:'100%',color:'#f23645',padding:'20px',textAlign:'center'}}><pre style={{fontSize:'12px',whiteSpace:'pre-wrap'}}>Vela Workspace Error: {error}</pre></div>}
      {!isMounted && !error && <div style={{display:'flex',alignItems:'center',justifyContent:'center',height:'100%',color:'#666' }}>Loading Vela workspace...</div>}
    </div>
  );
});

VelaWorkspace.displayName = 'VelaWorkspace';
export { VelaWorkspace, type VelaWorkspaceHandle, LAYOUT_PRESETS, type LayoutPreset, type CellConfig, type BarData, type BacktestResults, type NewsEventData };