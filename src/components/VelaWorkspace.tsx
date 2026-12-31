import { useEffect, useRef, useState, useImperativeHandle, forwardRef, useCallback } from 'react';
import { VelaWorkspace as VelaWorkspaceClass, type VelaWorkspaceOptions } from '@luxalgo/vela/workspace';
import { DARK_THEME, LIGHT_THEME, registerWidgetAction } from '@luxalgo/vela';

interface BarData {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface CellConfig {
  id: string;
  timeframe: string;
  title?: string;
}

interface LayoutPreset {
  id: string;
  name: string;
  cells: CellConfig[];
  layout: string; // Vela layout string: '2x2', '1x3', '2x1', '3x1', '4', etc.
}

// Predefined layouts with timeframe presets
const LAYOUT_PRESETS: LayoutPreset[] = [
  {
    id: 'single',
    name: 'Single Chart',
    layout: '1',
    cells: [{ id: 'main', timeframe: '1H', title: 'Main' }],
  },
  {
    id: '2x2',
    name: '2×2 Grid (4H/30m/15m/5m)',
    layout: '2x2',
    cells: [
      { id: 'main', timeframe: '4H', title: '4H' },
      { id: 'cell2', timeframe: '30m', title: '30m' },
      { id: 'cell3', timeframe: '15m', title: '15m' },
      { id: 'cell4', timeframe: '5m', title: '5m' },
    ],
  },
  {
    id: '1x3',
    name: '1×3 Vertical (4H/1H/15m)',
    layout: '1x3',
    cells: [
      { id: 'main', timeframe: '4H', title: '4H' },
      { id: 'cell2', timeframe: '1H', title: '1H' },
      { id: 'cell3', timeframe: '15m', title: '15m' },
    ],
  },
  {
    id: '2x1',
    name: '2×1 Horizontal (1H/15m)',
    layout: '2x1',
    cells: [
      { id: 'main', timeframe: '1H', title: '1H' },
      { id: 'cell2', timeframe: '15m', title: '15m' },
    ],
  },
  {
    id: '3x1',
    name: '3×1 Horizontal (4H/1H/15m)',
    layout: '3x1',
    cells: [
      { id: 'main', timeframe: '4H', title: '4H' },
      { id: 'cell2', timeframe: '1H', title: '1H' },
      { id: 'cell3', timeframe: '15m', title: '15m' },
    ],
  },
  {
    id: '4',
    name: '4 Vertical (4H/1H/15m/5m)',
    layout: '4',
    cells: [
      { id: 'main', timeframe: '4H', title: '4H' },
      { id: 'cell2', timeframe: '1H', title: '1H' },
      { id: 'cell3', timeframe: '15m', title: '15m' },
      { id: 'cell4', timeframe: '5m', title: '5m' },
    ],
  },
];

// Timeframe to milliseconds mapping
const TF_MS: Record<string, number> = {
  '1m': 60 * 1000,
  '5m': 5 * 60 * 1000,
  '15m': 15 * 60 * 1000,
  '30m': 30 * 60 * 1000,
  '1H': 60 * 60 * 1000,
  '2H': 2 * 60 * 60 * 1000,
  '3H': 3 * 60 * 60 * 1000,
  '4H': 4 * 60 * 60 * 1000,
  '1D': 24 * 60 * 60 * 1000,
  '1W': 7 * 24 * 60 * 60 * 1000,
};

// Resample bars from base timeframe to target timeframe
function resampleBars(bars: BarData[], baseTf: string, targetTf: string): BarData[] {
  const baseMs = TF_MS[baseTf] ?? 60 * 1000;
  const targetMs = TF_MS[targetTf] ?? 60 * 1000;
  
  if (targetMs <= baseMs) return bars; // No upsampling
  
  const ratio = targetMs / baseMs;
  if (!Number.isInteger(ratio)) {
    console.warn(`Cannot resample ${baseTf} to ${targetTf}: non-integer ratio`);
    return bars;
  }
  
  const resampled: BarData[] = [];
  for (let i = 0; i < bars.length; i += ratio) {
    const chunk = bars.slice(i, i + ratio);
    if (chunk.length === 0) continue;
    
    const first = chunk[0];
    const last = chunk[chunk.length - 1];
    let high = -Infinity;
    let low = Infinity;
    let volume = 0;
    
    for (const bar of chunk) {
      high = Math.max(high, bar.high);
      low = Math.min(low, bar.low);
      volume += bar.volume;
    }
    
    resampled.push({
      time: first.time,
      open: first.open,
      high,
      low,
      close: last.close,
      volume,
    });
  }
  
  return resampled;
}

interface BarData {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface CellConfig {
  id: string;
  timeframe: string;
  title?: string;
}

interface LayoutPreset {
  id: string;
  name: string;
  cells: CellConfig[];
  layout: string;
}

interface VelaWorkspaceHandle {
  getBars: () => BarData[];
  setPriceStyle: (style: string) => void;
  setSymbol: (symbol: string) => void;
  setTimeframe: (timeframe: string) => void;
  setLayout: (layoutId: string) => void;
  getLayout: () => string;
  getLayoutPresets: () => LayoutPreset[];
  replay: {
    play: (fromIndex?: number, intervalMs?: number) => Promise<void>;
    pause: () => void;
    step: () => void;
    stop: () => void;
    isPlaying: () => boolean;
  };
  _workspace: any;
}

interface VelaWorkspaceProps {
  bars: BarData[];
  importedBars: BarData[];
  dataSource: 'synthetic' | 'csv';
  symbol: string;
  timeframe: string; // Base timeframe (lowest, e.g., '5m')
  theme?: 'dark' | 'light';
  layout?: string; // Layout preset ID
  onReady?: (workspace: any) => void;
  onReplayChange?: (playing: boolean, currentIndex: number, total: number) => void;
  onReplayClick?: () => void;
}

const VelaWorkspace = forwardRef<VelaWorkspaceHandle, VelaWorkspaceProps>(({
  bars,
  importedBars,
  dataSource,
  symbol,
  timeframe: baseTimeframe = '5m',
  theme = 'dark',
  layout: layoutId = 'single',
  onReady,
  onReplayChange,
  onReplayClick,
}, ref) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<any>(null);
  const [isMounted, setIsMounted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(false);
  const replayListenersRef = useRef<Map<string, { play: any; pause: any; step: any; end: any }>>(new Map());
  const barsToUse = dataSource === 'csv' ? importedBars : bars;
  const onReplayClickRef = useRef(onReplayClick);
  const currentLayoutRef = useRef(layoutId);
  const cellBarsRef = useRef<Map<string, BarData[]>>(new Map());

  useEffect(() => {
    onReplayClickRef.current = onReplayClick;
  }, [onReplayClick]);

  // Get the layout preset
  const getLayoutPreset = useCallback((id: string): LayoutPreset | undefined => {
    return LAYOUT_PRESETS.find(p => p.id === id);
  }, []);

  // Build cell data for all cells in current layout
  const buildCellData = useCallback((): Record<string, any> => {
    const preset = getLayoutPreset(currentLayoutRef.current);
    if (!preset) return { main: { data: [] } };

    const cells: Record<string, any> = {};

    for (const cellConfig of preset.cells) {
      let cellBars: BarData[];
      
      if (cellConfig.timeframe === baseTimeframe) {
        cellBars = barsToUse;
      } else {
        // Resample from base timeframe
        cellBars = resampleBars(barsToUse, baseTimeframe, cellConfig.timeframe);
      }
      
      cellBarsRef.current.set(cellConfig.id, cellBars);
      
      cells[cellConfig.id] = {
        symbol,
        timeframe: cellConfig.timeframe,
        priceStyle: 'candles',
        bars: 500,
        data: cellBars.map(b => ({
          time: b.time,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume,
        })),
      };
    }

    return cells;
  }, [barsToUse, baseTimeframe, symbol]);

  // Build Vela workspace options for current layout
  const buildWorkspaceOptions = useCallback((): VelaWorkspaceOptions => {
    const preset = getLayoutPreset(currentLayoutRef.current);
    if (!preset) throw new Error(`Unknown layout: ${currentLayoutRef.current}`);

    return {
      layout: preset.layout,
      theme: theme === 'dark' ? DARK_THEME : LIGHT_THEME,
      symbol,
      timeframe: baseTimeframe,
      priceStyle: 'candles',
      defaultLanguage: 'en',
      currentPriceLine: true,
      logScale: false,
      animations: { zoom: true, pan: true, autoscale: true, intro: true },
      glow: 0.3,
      upColor: '#26a69a',
      downColor: '#ef5350',
      settings: { hidden: [] },
      priceAxis: { ticks: null },
      freePan: true,
      maxDevicePixelRatio: 2,
      webglAntialias: 'auto',
      drawingToolbar: true,
      indicatorPicker: true,
      sidebar: true,
      bottombar: true,
      topbar: {
        left: [
          'symbol',
          'compare',
          'timeframes',
          'style',
          'layout',
          'indicators',
          'actions',
          'undo-redo',
        ],
        right: [
          'alerts',
          'panels',
          'screenshot',
          'fullscreen',
        ],
      },
      cells: buildCellData(),
    };
  }, [theme, symbol, baseTimeframe, getLayoutPreset]);

  useEffect(() => {
    onReplayClickRef.current = onReplayClick;
  }, [onReplayClick]);

  useImperativeHandle(ref, () => ({
    getBars: () => barsToUse,
    setPriceStyle: (style: string) => {
      const ws = workspaceRef.current;
      if (ws) {
        const preset = getLayoutPreset(currentLayoutRef.current);
        for (const cellConfig of preset?.cells ?? []) {
          const cell = ws.cell(cellConfig.id);
          if (cell) cell.setPriceStyle(style);
        }
      }
    },
    setSymbol: (sym: string) => {
      const ws = workspaceRef.current;
      if (ws) {
        const preset = getLayoutPreset(currentLayoutRef.current);
        for (const cellConfig of preset?.cells ?? []) {
          const cell = ws.cell(cellConfig.id);
          if (cell) cell.setMarket(sym);
        }
      }
    },
    setTimeframe: (tf: string) => {
      const ws = workspaceRef.current;
      if (ws) {
        const cell = ws.cell('main');
        if (cell) cell.setTimeframe(tf);
      }
    },
    setLayout: (id: string) => {
      currentLayoutRef.current = id;
      if (workspaceRef.current) {
        workspaceRef.current.destroy();
        initWorkspace();
      }
    },
    getLayout: () => currentLayoutRef.current,
    getLayoutPresets: () => LAYOUT_PRESETS,
    replay: {
      play: async (fromIndex?: number, intervalMs?: number) => {
        const ws = workspaceRef.current;
        if (!ws) return;
        
        const preset = getLayoutPreset(currentLayoutRef.current);
        if (!preset) return;

        for (const cellConfig of preset.cells) {
          const cell = ws.cell(cellConfig.id);
          if (!cell) continue;
          
          const cellBars = cellBarsRef.current.get(cellConfig.id) ?? barsToUse;
          const idx = fromIndex ?? 0;
          
          await cell.chart.replay.start({ from: cellBars[idx]?.time });
          if (intervalMs != null) cell.chart.replay.play(intervalMs);
        }
      },
      pause: () => {
        const ws = workspaceRef.current;
        if (!ws) return;
        
        const preset = getLayoutPreset(currentLayoutRef.current);
        if (!preset) return;
        
        for (const cellConfig of preset.cells) {
          const cell = ws.cell(cellConfig.id);
          if (cell) cell.chart.replay.pause();
        }
      },
      step: () => {
        const ws = workspaceRef.current;
        if (!ws) return;
        
        const preset = getLayoutPreset(currentLayoutRef.current);
        if (!preset) return;
        
        for (const cellConfig of preset.cells) {
          const cell = ws.cell(cellConfig.id);
          if (cell) cell.chart.replay.step();
        }
      },
      stop: () => {
        const ws = workspaceRef.current;
        if (!ws) return;
        
        const preset = getLayoutPreset(currentLayoutRef.current);
        if (!preset) return;
        
        for (const cellConfig of preset.cells) {
          const cell = ws.cell(cellConfig.id);
          if (cell) cell.chart.replay.stop();
        }
      },
      isPlaying: () => {
        const ws = workspaceRef.current;
        if (!ws) return false;
        
        const cell = ws.cell('main');
        if (cell) return cell.chart.replay.state?.isPlaying ?? false;
        return false;
      },
    },
    _workspace: null,
  }), [getLayoutPreset, baseTimeframe, symbol, theme, barsToUse]);

  // Initialize workspace
  const initWorkspace = useCallback(() => {
    if (mountedRef.current || !containerRef.current) return;
    if (barsToUse.length === 0) return;

    mountedRef.current = true;

    let ws: any = null;
    let cleanupDone = false;
    let unregisterReplayAction: (() => void) | null = null;
    let unregisterLayoutAction: (() => void) | null = null;

    const cleanup = () => {
      if (cleanupDone) return;
      cleanupDone = true;

      unregisterReplayAction?.();
      unregisterReplayAction = null;
      unregisterLayoutAction?.();
      unregisterLayoutAction = null;

      // Remove replay event listeners for all cells
      const preset = getLayoutPreset(currentLayoutRef.current);
      if (preset && ws) {
        for (const cellConfig of preset.cells) {
          const cell = ws.cell(cellConfig.id);
          if (cell && cell.chart) {
            const listeners = replayListenersRef.current.get(cellConfig.id);
            if (listeners) {
              const chart = cell.chart;
              const methods = ['off', 'removeListener', 'removeEventListener'];
              for (const method of methods) {
                if (typeof chart[method] === 'function') {
                  chart[method]('replay:play', listeners.play);
                  chart[method]('replay:pause', listeners.pause);
                  chart[method]('replay:step', listeners.step);
                  chart[method]('replay:end', listeners.end);
                  break;
                }
              }
            }
          }
        }
        replayListenersRef.current.clear();
      }

      if (ws) {
        ws.destroy();
        workspaceRef.current = null;
        mountedRef.current = false;
        setIsMounted(false);
      }
    };

    try {
      const options = buildWorkspaceOptions();

      unregisterReplayAction = registerWidgetAction({
        id: 'backtest-replay',
        target: 'topbar',
        label: 'Replay',
        icon: 'replay',
        align: 'left',
        order: 200,
        run: () => onReplayClickRef.current?.(),
      });

      // Register layout selector action
      unregisterLayoutAction = registerWidgetAction({
        id: 'layout-selector',
        target: 'topbar',
        label: 'Layout',
        icon: 'layout',
        align: 'left',
        order: 190,
        run: () => {
          // Vela's native layout picker handles this
        },
      });

      ws = new VelaWorkspaceClass(containerRef.current!, options);
      workspaceRef.current = ws;
      setIsMounted(true);

      // Listen to replay state changes for all cells
      const preset = getLayoutPreset(currentLayoutRef.current);
      if (preset) {
        for (const cellConfig of preset.cells) {
          const cell = ws.cell(cellConfig.id);
          if (!cell) continue;

          const playHandler = () => {
            onReplayChange?.(true, cell.chart.replay.state?.currentIndex ?? 0, cellBarsRef.current.get(cellConfig.id)?.length ?? barsToUse.length);
          };
          const pauseHandler = () => {
            onReplayChange?.(false, cell.chart.replay.state?.currentIndex ?? 0, cellBarsRef.current.get(cellConfig.id)?.length ?? barsToUse.length);
          };
          const stepHandler = () => {
            onReplayChange?.(false, cell.chart.replay.state?.currentIndex ?? 0, cellBarsRef.current.get(cellConfig.id)?.length ?? barsToUse.length);
          };
          const endHandler = () => {
            onReplayChange?.(false, cell.chart.replay.state?.currentIndex ?? 0, cellBarsRef.current.get(cellConfig.id)?.length ?? barsToUse.length);
          };

          replayListenersRef.current.set(cellConfig.id, { play: playHandler, pause: pauseHandler, step: stepHandler, end: endHandler });

          cell.chart.on('replay:play', playHandler);
          cell.chart.on('replay:pause', pauseHandler);
          cell.chart.on('replay:step', stepHandler);
          cell.chart.on('replay:end', endHandler);
        }
      }

      ws.on('state:changed', () => {
        // State changed
      });

      onReady?.(ws);
    } catch (error) {
      console.error('VelaWorkspace initialization failed:', error);
      setError(error instanceof Error ? error.message : 'Unknown error');
      setIsMounted(false);
    }

    return cleanup;
  }, [buildWorkspaceOptions, getLayoutPreset, baseTimeframe, symbol, theme, barsToUse]);

  // Only run once on mount, and when layout changes
  useEffect(() => {
    if (mountedRef.current || !containerRef.current) return;
    if (barsToUse.length === 0) return;

    initWorkspace();

    return () => {
      // Cleanup handled by initWorkspace's return
    };
  }, [initWorkspace]);

  // Update cell data when base bars change (but not layout)
  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws || !isMounted) return;

    const preset = getLayoutPreset(currentLayoutRef.current);
    if (!preset) return;

    // Update each cell's data
    for (const cellConfig of preset.cells) {
      const cell = ws.cell(cellConfig.id);
      if (!cell) continue;

      let cellBars: BarData[];
      if (cellConfig.timeframe === baseTimeframe) {
        cellBars = barsToUse;
      } else {
        cellBars = resampleBars(barsToUse, baseTimeframe, cellConfig.timeframe);
      }
      cellBarsRef.current.set(cellConfig.id, cellBars);

      cell.chart.setData({
        [cellConfig.id]: cellBars.map(b => ({
          time: b.time,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume,
        })),
      });
    }
  }, [barsToUse, baseTimeframe, symbol, isMounted, getLayoutPreset]);

  return (
    <div
      ref={containerRef}
      style={{ width: '100%', height: '100%', minHeight: '600px' }}
      className="vela-workspace-container"
    >
      {error && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#f23645', padding: '20px', textAlign: 'center' }}>
          <pre style={{ fontSize: '12px', whiteSpace: 'pre-wrap' }}>Vela Workspace Error: {error}</pre>
        </div>
      )}
      {!isMounted && !error && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#666' }}>
          Loading Vela workspace...
        </div>
      )}
    </div>
  );
});

VelaWorkspace.displayName = 'VelaWorkspace';

export { VelaWorkspace, type VelaWorkspaceHandle, LAYOUT_PRESETS };
export type { LayoutPreset, CellConfig, BarData };