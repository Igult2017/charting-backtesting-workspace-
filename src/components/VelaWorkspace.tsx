import { useEffect, useRef, useState, useImperativeHandle, forwardRef } from 'react';
import { VelaWorkspace as VelaWorkspaceClass, type VelaWorkspaceOptions } from '@luxalgo/vela/workspace';
import { DARK_THEME, LIGHT_THEME } from '@luxalgo/vela';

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
    play: (fromIndex?: number) => void;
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
}, ref) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<any>(null);
  const [isMounted, setIsMounted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const barsToUse = dataSource === 'csv' ? importedBars : bars;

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
      play: (fromIndex?: number) => {
        const ws = workspaceRef.current;
        if (ws) {
          const cell = ws.cell('main');
          if (cell) {
            const activeBars = barsToUse;
            const idx = fromIndex ?? 0;
            cell.chart.replay.start({ from: activeBars[idx]?.time });
          }
        }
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

  useEffect(() => {
    if (!containerRef.current || isMounted) return;

    const activeBars = barsToUse;
    if (activeBars.length === 0) return;

    let ws: any = null;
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
        cells: {
          main: {
            symbol,
            timeframe,
            priceStyle: 'candles',
            bars: 500,
            data: activeBars.map(b => ({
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

      ws = new VelaWorkspaceClass(containerRef.current!, options);
      workspaceRef.current = ws;
      setIsMounted(true);

      // Listen to replay state changes
      const cell = ws.cell('main');
      if (cell) {
        cell.chart.on('replay:play', () => {
          onReplayChange?.(true, cell.chart.replay.state?.currentIndex ?? 0, activeBars.length);
        });
        cell.chart.on('replay:pause', () => {
          onReplayChange?.(false, cell.chart.replay.state?.currentIndex ?? 0, activeBars.length);
        });
        cell.chart.on('replay:step', () => {
          onReplayChange?.(false, cell.chart.replay.state?.currentIndex ?? 0, activeBars.length);
        });
        cell.chart.on('replay:end', () => {
          onReplayChange?.(false, cell.chart.replay.state?.currentIndex ?? 0, activeBars.length);
        });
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

    return () => {
      if (ws) {
        ws.destroy();
        workspaceRef.current = null;
        setIsMounted(false);
      }
    };
  }, [isMounted, barsToUse, theme, symbol, timeframe, onReplayChange]);

  // Update data when bars change
  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws || !isMounted) return;

    const cell = ws.cell('main');
    if (!cell) return;

    const activeBars = barsToUse;
    if (activeBars.length === 0) return;

    // Update the cell's data
    cell.chart.setData({
      main: activeBars.map(b => ({
        time: b.time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      })),
    });
  }, [barsToUse, isMounted]);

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