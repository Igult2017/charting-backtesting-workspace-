import { useEffect, useRef, useCallback, useState, useImperativeHandle, forwardRef } from 'react';
import { createChart, darkTheme, lightTheme, type Chart, type IndicatorApi } from 'openalgo-charts';
import '../../openalgo-charts/src/indicators/index.ts';
import { generateCandles } from '../data/candles';
import { findSymbolOrDefault } from '../data/symbols';
import { findTimeframeOrDefault } from '../data/timeframes';
import { feed } from '../lib/dataFeed';
import { WsReplayFeed } from '../lib/wsFeed';

const SERIES_TYPE_MAP: Record<string, string> = {
  candles: 'candlestick',
  hollow: 'hollow-candle',
  line: 'line',
  area: 'area',
};

const INDICATOR_LIST = [
  { id: 'ema', label: 'EMA', pane: 'onchart' },
  { id: 'bollinger', label: 'Bollinger Bands', pane: 'onchart' },
  { id: 'macd', label: 'MACD', pane: 'pane' },
  { id: 'rsi', label: 'RSI', pane: 'pane' },
  { id: 'vwap', label: 'VWAP', pane: 'onchart' },
  { id: 'supertrend', label: 'Supertrend', pane: 'onchart' },
  { id: 'atr', label: 'ATR', pane: 'pane' },
  { id: 'stochastic', label: 'Stochastic', pane: 'pane' },
];

interface ChartProps {
  symbolId: string;
  tfId: string;
  chartStyle: 'candles' | 'hollow' | 'line' | 'area';
  useWs?: boolean;
  themeMode?: 'dark' | 'light';
  activeIndicators?: string[];
}

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ChartHandle {
  stepBar: () => void;
  play: (speed?: number) => void;
  pause: () => void;
  seek: (tsUtcMs: number) => void;
  getBars: () => Candle[];
}

export default forwardRef<ChartHandle, ChartProps>(function ChartPanel({
  symbolId,
  tfId,
  chartStyle,
  useWs = false,
  themeMode = 'dark',
  activeIndicators = [],
}: ChartProps, ref) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<Chart | null>(null);
  const seriesRef = useRef<ReturnType<Chart['addSeries']> | null>(null);
  const wsRef = useRef<WsReplayFeed | null>(null);
  const barsRef = useRef<Candle[]>([]);
  const indicatorRefs = useRef<Map<string, IndicatorApi>>(new Map());
  const [isPlaying, setIsPlaying] = useState(false);

  const symbol = findSymbolOrDefault(symbolId);
  const tf = findTimeframeOrDefault(tfId);
  const theme = themeMode === 'light' ? lightTheme : darkTheme;

  const setData = useCallback((bars: Candle[]) => {
    barsRef.current = bars;
    const series = seriesRef.current;
    if (!series) return;
    series.setData(bars.map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })));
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

  useImperativeHandle(ref, () => ({ stepBar, play, pause, seek, getBars }));

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = createChart(el, {
      theme,
      priceAxisWidth: 74,
      timeAxisHeight: 26,
      crosshairMode: 'normal',
      zoomAnchor: 'right',
      animZoom: true,
    });
    chartRef.current = chart;

    const series = chart.addSeries(SERIES_TYPE_MAP[chartStyle] as any, {
      priceFormat: { type: 'price', minMove: symbol.pip, precision: symbol.digits },
    });
    seriesRef.current = series;

    const candles = generateCandles(symbol, tf, 220);
    setData(candles);

    // Apply active indicators
    activeIndicators.forEach(id => {
      const existing = indicatorRefs.current.get(id);
      if (existing) return;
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
      chart.destroy();
      chartRef.current = null;
      seriesRef.current = null;
      indicatorRefs.current.clear();
    };
  }, []);

  // Re-subscribe when symbol/timeframe/theme changes
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;
    chart.setSeriesType(series, SERIES_TYPE_MAP[chartStyle] as any);
    const candles = generateCandles(symbol, tf, 220);
    setData(candles);
    feed.setSymbol(symbolId);
    feed.setTimeframe(tfId);
  }, [symbolId, tfId, chartStyle, setData]);

  // Apply / remove indicators when the active list changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    // Remove indicators no longer active
    indicatorRefs.current.forEach((api, id) => {
      if (!activeIndicators.includes(id)) {
        api.remove();
        indicatorRefs.current.delete(id);
      }
    });

    // Add newly active indicators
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
