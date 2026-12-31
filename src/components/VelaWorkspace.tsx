import { useEffect, useRef, useState, useImperativeHandle, forwardRef } from 'react';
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

interface VelaWorkspaceHandle {
  getBars: () => BarData[];
  setPriceStyle: (style: string) => void;
  setSymbol: (symbol: string) => void;
  setTimeframe: (timeframe: string) => void;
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
  timeframe: string;
  theme?: 'dark' | 'light';
  onReady?: (workspace: any) => void;
  onReplayChange?: (playing: boolean, currentIndex: number, total: number) => void;
  onReplayClick?: () => void;
}

const VelaWorkspace = forwardRef<VelaWorkspaceHandle, VelaWorkspaceProps>(({
  bars,
  importedBars,
  dataSource,
  symbol,
  timeframe,
  theme = 'dark',
  onReady,
  onReplayChange,
  onReplayClick,
}, ref) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<any>(null);
  const [isMounted, setIsMounted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(false);
  const replayListenersRef = useRef<{ play: any; pause: any; step: any; end: any } | null>(null);
  const barsToUse = dataSource === 'csv' ? importedBars : bars;
  const onReplayClickRef = useRef(onReplayClick);

  useEffect(() => {
    onReplayClickRef.current = onReplayClick;
  }, [onReplayClick]);

  useImperativeHandle(ref, () => ({
    getBars: () => barsToUse,
    setPriceStyle: (style: string) => {
      const ws = workspaceRef.current;
      if (ws) {
        const cell = ws.cell('main');
        if (cell) cell.setPriceStyle(style);
      }
    },
    setSymbol: (sym: string) => {
      const ws = workspaceRef.current;
      if (ws) {
        const cell = ws.cell('main');
        if (cell) cell.setMarket(sym);
      }
    },
    setTimeframe: (tf: string) => {
      const ws = workspaceRef.current;
      if (ws) {
        const cell = ws.cell('main');
        if (cell) cell.setTimeframe(tf);
      }
    },
    replay: {
      play: async (fromIndex?: number, intervalMs?: number) => {
        const ws = workspaceRef.current;
        if (!ws) return;
        const cell = ws.cell('main');
        if (!cell) return;
        const activeBars = barsToUse;
        const idx = fromIndex ?? 0;
        await cell.chart.replay.start({ from: activeBars[idx]?.time });
        if (intervalMs != null) cell.chart.replay.play(intervalMs);
      },
      pause: () => {
        const ws = workspaceRef.current;
        if (ws) {
          const cell = ws.cell('main');
          if (cell) cell.chart.replay.pause();
        }
      },
      step: () => {
        const ws = workspaceRef.current;
        if (ws) {
          const cell = ws.cell('main');
          if (cell) cell.chart.replay.step();
        }
      },
      stop: () => {
        const ws = workspaceRef.current;
        if (ws) {
          const cell = ws.cell('main');
          if (cell) cell.chart.replay.stop();
        }
      },
      isPlaying: () => {
        const ws = workspaceRef.current;
        if (ws) {
          const cell = ws.cell('main');
          if (cell) return cell.chart.replay.state?.isPlaying ?? false;
        }
        return false;
      },
    },
    _workspace: null,
  }), []);

  // Only run once on mount
  useEffect(() => {
    if (mountedRef.current || !containerRef.current) {
      return;
    }
    if (barsToUse.length === 0) {
      return;
    }

    mountedRef.current = true;

    let ws: any = null;
    let cleanupDone = false;
    let unregisterReplayAction: (() => void) | null = null;

    const cleanup = () => {
      if (cleanupDone) return;
      cleanupDone = true;

      unregisterReplayAction?.();
      unregisterReplayAction = null;

      // Remove replay event listeners - try multiple possible method names
      if (replayListenersRef.current && ws) {
        const cell = ws.cell('main');
        if (cell && cell.chart) {
          const chart = cell.chart;
          const listeners = replayListenersRef.current;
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
        replayListenersRef.current = null;
      }

      if (ws) {
        ws.destroy();
        workspaceRef.current = null;
        mountedRef.current = false;
        setIsMounted(false);
      }
    };

    try {
      const options: VelaWorkspaceOptions = {
        layout: '4',
        theme: theme === 'dark' ? DARK_THEME : LIGHT_THEME,
        symbol,
        timeframe,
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
        // Configure native topbar with all built-in features
        topbar: {
          left: [
            'symbol',      // Symbol picker with search
            'compare',     // Compare symbols
            'timeframes',  // Timeframe picker
            'style',       // Chart style (candles, line, area, etc.)
            'layout',      // Layout picker (multi-chart)
            'indicators',  // Indicator picker
            'actions',     // Drawing actions
            'undo-redo',   // Undo/Redo buttons
          ],
          right: [
            'alerts',      // Alerts bell
            'panels',      // Sidebar toggle
            'screenshot',  // Screenshot button
            'fullscreen',  // Fullscreen toggle
          ],
        },
        cells: {
          main: {
            symbol,
            timeframe,
            priceStyle: 'candles',
            bars: 500,
            data: barsToUse.map(b => ({
              time: b.time,
              open: b.open,
              high: b.high,
              low: b.low,
              close: b.close,
              volume: b.volume,
            })),
          },
        },
      };

      unregisterReplayAction = registerWidgetAction({
        id: 'backtest-replay',
        target: 'topbar',
        label: 'Replay',
        icon: 'replay',
        align: 'left',
        order: 200,
        run: () => onReplayClickRef.current?.(),
      });

      ws = new VelaWorkspaceClass(containerRef.current!, options);
      workspaceRef.current = ws;
      setIsMounted(true);

      // Listen to replay state changes - store listeners for cleanup
      const cell = ws.cell('main');
      if (cell) {
        const playHandler = () => {
          onReplayChange?.(true, cell.chart.replay.state?.currentIndex ?? 0, barsToUse.length);
        };
        const pauseHandler = () => {
          onReplayChange?.(false, cell.chart.replay.state?.currentIndex ?? 0, barsToUse.length);
        };
        const stepHandler = () => {
          onReplayChange?.(false, cell.chart.replay.state?.currentIndex ?? 0, barsToUse.length);
        };
        const endHandler = () => {
          onReplayChange?.(false, cell.chart.replay.state?.currentIndex ?? 0, barsToUse.length);
        };

        replayListenersRef.current = { play: playHandler, pause: pauseHandler, step: stepHandler, end: endHandler };

        cell.chart.on('replay:play', playHandler);
        cell.chart.on('replay:pause', pauseHandler);
        cell.chart.on('replay:step', stepHandler);
        cell.chart.on('replay:end', endHandler);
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
  }, []); // Empty deps - only run once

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

export { VelaWorkspace, type VelaWorkspaceHandle };