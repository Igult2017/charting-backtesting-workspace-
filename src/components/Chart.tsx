import { useEffect, useRef, useCallback, useState, useImperativeHandle, forwardRef } from 'react';
import { createChart, darkTheme, lightTheme, type Chart } from 'openalgo-charts';
import { DrawingController } from '../../openalgo-charts/src/draw/controller';
import 'openalgo-charts/indicators';
import { generateCandles, generateCandlesFromStart } from '../data/candles';
import { findSymbolOrDefault } from '../data/symbols';
import { findTimeframeOrDefault } from '../data/timeframes';
import { feed } from '../lib/dataFeed';
import { WsReplayFeed } from '../lib/wsFeed';
import { registerOrderFlowIndicators } from '../lib/orderflow/chartIndicators';
import { setOrderFlowTicks } from '../lib/orderflow/tickStore';
import type { OrderFlowTick } from '../lib/orderflow/types';

registerOrderFlowIndicators();

const SERIES_TYPE_MAP: Record<string, string> = {
  candles: 'candlestick',
  hollow: 'hollow-candle',
  line: 'line',
  area: 'area',
};

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ChartProps {
  symbolId: string;
  tfId: string;
  chartStyle: 'candles' | 'hollow' | 'line' | 'area';
  useWs?: boolean;
  themeMode?: 'dark' | 'light';
  activeIndicators?: string[];
  startTime?: number; // epoch ms for backtest start
  importedBars?: Candle[]; // imported CSV bars
  dataSource?: 'synthetic' | 'csv'; // data source
  ticks?: OrderFlowTick[]; // order-flow ticks for the active symbol
}

export interface ChartHandle {
  stepBar: () => void;
  play: (speed?: number) => void;
  pause: () => void;
  seek: (tsUtcMs: number) => void;
  getBars: () => Candle[];
  getChart: () => Chart | null;
  getDrawingController: () => DrawingController | null;
  setActiveTool: (toolId: string | null) => void;
  activeTool: () => string | null;
  toggleEraser: () => void;
  isErasing: () => boolean;
  undo: () => void;
  redo: () => void;
  deleteSelected: () => void;
  // Replay controls
  startReplay: (startTimeMs: number) => void;
  stepReplay: () => void;
  playReplay: (speedMs?: number) => void;
  pauseReplay: () => void;
  stopReplay: () => void;
  getReplayState: () => { currentBarIndex: number; totalBars: number; isReplaying: boolean };
}

const INDICATOR_LIST = [
  { id: 'ema', label: 'EMA', pane: 'onchart' },
  { id: 'bollinger', label: 'Bollinger Bands', pane: 'onchart' },
  { id: 'macd', label: 'MACD', pane: 'pane' },
  { id: 'rsi', label: 'RSI', pane: 'pane' },
  { id: 'vwap', label: 'VWAP', pane: 'onchart' },
  { id: 'supertrend', label: 'Supertrend', pane: 'onchart' },
  { id: 'atr', label: 'ATR', pane: 'pane' },
  { id: 'stochastic', label: 'Stochastic', pane: 'pane' },
  { id: 'order-flow-cvd', label: 'Order Flow CVD', pane: 'pane' },
  { id: 'order-flow-delta', label: 'Order Flow Delta', pane: 'pane' },
  { id: 'order-flow-imbalance', label: 'Order Flow Imbalance', pane: 'pane' },
  { id: 'order-flow-footprint', label: 'Order Flow Footprint', pane: 'pane' },
  { id: 'order-flow-depth', label: 'Order Flow Depth', pane: 'pane' },
];

export default forwardRef<ChartHandle, ChartProps>(function ChartPanel({
  symbolId,
  tfId,
  chartStyle,
  useWs = false,
  themeMode = 'dark',
  activeIndicators = [],
  startTime,
  importedBars,
  dataSource = 'synthetic',
  ticks,
}: ChartProps, ref) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<Chart | null>(null);
  const seriesRef = useRef<ReturnType<Chart['addSeries']> | null>(null);
  const drawRef = useRef<DrawingController | null>(null);
  const wsRef = useRef<WsReplayFeed | null>(null);
  const barsRef = useRef<Candle[]>([]);
  const indicatorRefs = useRef<Map<string, ReturnType<Chart['addIndicator']>>>(new Map());
  const [isPlaying, setIsPlaying] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [replayTimer, setReplayTimer] = useState<ReturnType<typeof setInterval> | null>(null);
  const [currentBarIndex, setCurrentBarIndex] = useState(0);

  const symbol = findSymbolOrDefault(symbolId);
  const tf = findTimeframeOrDefault(tfId);
  const theme = themeMode === 'light' ? lightTheme : darkTheme;

  const setData = useCallback((bars: Candle[]) => {
    barsRef.current = bars;
    const series = seriesRef.current;
    if (!series) return;
    series.setData(bars.map(b => ({
      time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume,
    })));
  }, []);

  const updateBar = useCallback((bar: Candle) => {
    barsRef.current = [...barsRef.current.slice(0, -1), bar];
    const series = seriesRef.current;
    if (!series) return;
    series.update({ time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume ?? 0 });
  }, []);

  const stepBar = useCallback(() => {
    const ws = wsRef.current;
    if (ws) { ws.step('bar'); return; }
  }, []);

  const play = useCallback((speed = 10) => {
    setIsPlaying(true);
    wsRef.current?.play(speed);
  }, []);

  const pause = useCallback(() => {
    setIsPlaying(false);
    wsRef.current?.pause();
  }, []);

  const seek = useCallback((tsUtcMs: number) => {
    wsRef.current?.seek(tsUtcMs);
  }, []);

  const getBars = useCallback(() => [...barsRef.current], []);
  const getChart = useCallback(() => chartRef.current, []);
  const getDrawingController = useCallback(() => drawRef.current, []);
  const setActiveTool = useCallback((toolId: string | null) => {
    drawRef.current?.setTool(toolId);
  }, []);
  const toggleEraser = useCallback(() => {
    const draw = drawRef.current;
    if (!draw) return;
    draw.setEraser(!draw.erasing());
  }, []);
  const isErasing = useCallback(() => drawRef.current?.erasing() ?? false, []);
  const undo = useCallback(() => { drawRef.current?.undo(); }, []);
  const redo = useCallback(() => { drawRef.current?.redo(); }, []);
  const deleteSelected = useCallback(() => {
    const draw = drawRef.current;
    if (!draw) return;
    const sel = draw.selection();
    if (sel.length) draw.removeMany(sel);
  }, []);

  // Replay controls
  const startReplay = useCallback((startTimeMs: number) => {
    const candles = dataSource === 'csv' && importedBars ? importedBars : generateCandlesFromStart(symbolId, tf.seconds, startTimeMs, 220);
    setData(candles);
    setCurrentBarIndex(0);
    setReplaying(false);
    if (replayTimer) clearInterval(replayTimer);
    setReplayTimer(null);
  }, [symbol.id, tf.seconds, setData, replayTimer]);

  const stepReplay = useCallback(() => {
    const bars = barsRef.current;
    if (currentBarIndex >= bars.length - 1) return;
    setCurrentBarIndex(prev => prev + 1);
  }, [currentBarIndex]);

  const playReplay = useCallback((speedMs = 500) => {
    setReplaying(true);
    const timer = setInterval(() => {
      setCurrentBarIndex(prev => {
        if (prev >= barsRef.current.length - 1) {
          clearInterval(timer);
          setReplaying(false);
          setReplayTimer(null);
          return prev;
        }
        return prev + 1;
      });
    }, speedMs);
    setReplayTimer(timer);
  }, []);

  const pauseReplay = useCallback(() => {
    setReplaying(false);
    if (replayTimer) clearInterval(replayTimer);
    setReplayTimer(null);
  }, [replayTimer]);

  const stopReplay = useCallback(() => {
    setReplaying(false);
    setCurrentBarIndex(0);
    if (replayTimer) clearInterval(replayTimer);
    setReplayTimer(null);
  }, [replayTimer]);

  const getReplayState = useCallback(() => ({
    currentBarIndex,
    totalBars: barsRef.current.length,
    isReplaying: replaying,
  }), [currentBarIndex, replaying]);

  useImperativeHandle(ref, () => ({
    stepBar, play, pause, seek, getBars,
    getChart, getDrawingController,
    setActiveTool, activeTool: () => drawRef.current?.activeTool() ?? null,
    toggleEraser, isErasing, undo, redo, deleteSelected,
    startReplay, stepReplay, playReplay, pauseReplay, stopReplay, getReplayState,
  }));

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = createChart(el, {
      theme,
      priceAxisWidth: 74,
      timeAxisHeight: 26,
      crosshairMode: 'normal',
      crosshairSnapToBar: true,
      zoomAnchor: 'right',
      animZoom: true,
      navigation: {
        panEnabled: true,
        zoomEnabled: true,
        mousePan: 'both',
        defaultVisibleBars: 0,
      },
      axisChrome: {
        sessionClock: true,
        barCountdown: true,
        clock: () => Date.now() / 1000,
      },
    });
    chartRef.current = chart;

    const series = chart.addSeries(SERIES_TYPE_MAP[chartStyle] as any, {
      priceFormat: { type: 'price', minMove: symbol.pip, precision: symbol.digits },
    });
    seriesRef.current = series;

    const candles = dataSource === 'csv' && importedBars
      ? importedBars
      : startTime ? generateCandlesFromStart(symbol.id, tf.seconds, startTime, 220) : generateCandles(symbol.id, tf.seconds, 220);
    setData(candles);
    setCurrentBarIndex(0);

    const draw = new DrawingController(chart, { magnet: true });
    drawRef.current = draw;

    activeIndicators.forEach(id => {
      const info = INDICATOR_LIST.find(i => i.id === id);
      if (!info) return;
      const api = chart.addIndicator(id, {}, { paneIndex: info.pane === 'pane' ? 1 : 0 });
      indicatorRefs.current.set(id, api);
    });

    if (useWs) {
      const ws = new WsReplayFeed();
      wsRef.current = ws;
      ws.connect().then(() => {
        ws.subscribeBars(
          { symbol: symbolId, exchange: '', interval: tfId },
          (bar) => updateBar({ time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume ?? 0 }),
        );
        if (isPlaying) ws.play(10);
      });
    } else {
      feed.setSymbol(symbolId);
      feed.setTimeframe(tfId);
      const unsub = feed.subscribeBars(
        { symbol: symbolId, exchange: '', interval: tfId },
        (bar) => updateBar({ time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume ?? 0 }),
      );
      return () => { unsub(); };
    }

    return () => {
      wsRef.current?.disconnect();
      if (replayTimer) clearInterval(replayTimer);
      draw.destroy();
      chart.destroy();
      chartRef.current = null;
      seriesRef.current = null;
      drawRef.current = null;
      indicatorRefs.current.clear();
    };
  }, []);

  useEffect(() => {
    setOrderFlowTicks(symbolId, ticks ?? []);
  }, [symbolId, ticks]);

  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;
    chart.setSeriesType(series, SERIES_TYPE_MAP[chartStyle] as any);
    const candles = dataSource === 'csv' && importedBars
      ? importedBars
      : startTime ? generateCandlesFromStart(symbol.id, tf.seconds, startTime, 220) : generateCandles(symbol.id, tf.seconds, 220);
    setData(candles);
    setCurrentBarIndex(0);
    feed.setSymbol(symbolId);
    feed.setTimeframe(tfId);
  }, [symbolId, tfId, chartStyle, startTime, setData]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    indicatorRefs.current.forEach((api, id) => {
      if (!activeIndicators.includes(id)) {
        api.remove();
        indicatorRefs.current.delete(id);
      }
    });

    activeIndicators.forEach(id => {
      const existing = indicatorRefs.current.get(id);
      if (existing) return;
      const info = INDICATOR_LIST.find(i => i.id === id);
      if (!info) return;
      const api = chart.addIndicator(id, {}, { paneIndex: info.pane === 'pane' ? 1 : 0 });
      indicatorRefs.current.set(id, api);
    });
  }, [activeIndicators, chartRef.current]);

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden" style={{ backgroundColor: themeMode === 'light' ? '#f8fafc' : '#0b0e14' }}>
    </div>
  );
});
