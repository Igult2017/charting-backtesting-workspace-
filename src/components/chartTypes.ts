//! Shared chart types

export interface BarData {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface NewsEventData {
  ts_utc_ms: number;
  currency: string;
  impact: 'High' | 'Medium' | 'Low';
  title: string;
  description: string;
  actual: string;
  forecast: string;
  previous: string;
  source: string;
}

export interface EquityData {
  time: number;
  equity: number;
  drawdown?: number;
}