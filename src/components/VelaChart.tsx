import { useEffect, useRef, useState, useImperativeHandle, forwardRef } from 'react';
import { VelaWorkspace, type VelaWorkspaceOptions } from '@luxalgo/vela/workspace';
import { DARK_THEME, LIGHT_THEME } from '@luxalgo/vela';

interface BarData {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface VelaChartHandle {
  getBars: () => BarData[];
  setPriceStyle: (style: string) => void;
  setActiveTool: (tool: string | null) => void;
  undo: () => void;
  redo: () => void;
  deleteSelected: () => void;
  _workspace: any;
}

interface VelaChartProps {
  bars: BarData[];
  importedBars: BarData[];
  dataSource: 'synthetic' | 'csv';
  replayState: {
    isPlaying: boolean;
    currentIndex: number;
    speed: number;
  };
  _onReplayAction: (action: 'play' | 'pause' | 'step' | 'stop', index?: number) => void;
  _startTime?: number;
  equityData?: { time: number; equity: number; drawdown?: number }[];
  theme?: 'dark' | 'light';
  onReady?: (workspace: any) => void;
}

const VelaChart = forwardRef<VelaChartHandle, VelaChartProps>(({
  bars,
  importedBars,
  dataSource,
  replayState,
  _onReplayAction,
  _startTime,
  equityData,
  theme = 'dark',
  onReady,
}, ref) => {
  void _onReplayAction;
  void _startTime;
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
    setActiveTool: (tool: string | null) => {
      const ws = workspaceRef.current;
      if (ws) {
        const cell = ws.cell('main');
        if (cell && cell.chart) {
          if (tool === 'trend-line') cell.chart.setActiveTool('trendLine');
          else if (tool === 'horizontal-line') cell.chart.setActiveTool('horizontalLine');
          else if (tool === 'vertical-line') cell.chart.setActiveTool('verticalLine');
          else if (tool === 'rectangle') cell.chart.setActiveTool('rectangle');
          else if (tool === 'fib-retracement') cell.chart.setActiveTool('fibonacciRetracement');
          else if (tool === 'measure') cell.chart.setActiveTool('measure');
          else cell.chart.setActiveTool('crosshair');
        }
      }
    },
    undo: () => {
      const ws = workspaceRef.current;
      if (ws) {
        const cell = ws.cell('main');
        if (cell) cell.history.undo();
      }
    },
    redo: () => {
      const ws = workspaceRef.current;
      if (ws) {
        const cell = ws.cell('main');
        if (cell) cell.history.redo();
      }
    },
    deleteSelected: () => {
      const ws = workspaceRef.current;
      if (ws) {
        const cell = ws.cell('main');
        if (cell && cell.chart) cell.chart.deleteSelected();
      }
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
      layout: false,
      theme: theme === 'dark' ? DARK_THEME : LIGHT_THEME,
      symbol: 'BTCUSD',
      timeframe: '1h',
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
          symbol: 'BTCUSD',
          timeframe: '1h',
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

    ws = new VelaWorkspace(containerRef.current!, options);
    workspaceRef.current = ws;
    setIsMounted(true);

    ws.on('state:changed', () => {
      // State changed - could persist if needed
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
  }, [isMounted, barsToUse, theme]);

  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws) return;

    const cell = ws.cell('main');
    if (!cell) return;

    if (replayState.isPlaying) {
      cell.chart.replay.start({ from: barsToUse[replayState.currentIndex]?.time });
    } else {
      cell.chart.replay.pause();
    }
  }, [replayState.isPlaying, replayState.currentIndex, barsToUse]);

  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws || !equityData || equityData.length === 0) return;

    const cell = ws.cell('main');
    if (!cell) return;

    try {
      const equitySeries = cell.chart.addSeries('line', {
        color: '#2196F3',
        lineWidth: 2,
        priceScaleId: 'equity',
        title: 'Equity',
      });

      equitySeries.setData(equityData.map(d => ({ time: d.time, value: d.equity })));

      cell.chart.applyOptions({
        priceScale: {
          priceOnly: false,
        },
      });
    } catch (e) {
      console.warn('Failed to add equity series:', e);
    }
  }, [equityData]);

  return (
    <div
      ref={containerRef}
      style={{ width: '100%', height: '500px', minHeight: '500px' }}
      className="vela-chart-container"
    >
      {error && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '500px', color: '#f23645', padding: '20px', textAlign: 'center' }}>
          <pre style={{ fontSize: '12px', whiteSpace: 'pre-wrap' }}>Vela Chart Error: {error}</pre>
        </div>
      )}
      {!isMounted && !error && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '500px', color: '#666' }}>
          Loading Vela chart...
        </div>
      )}
    </div>
  );
});

VelaChart.displayName = 'VelaChart';

export { VelaChart, type VelaChartHandle };