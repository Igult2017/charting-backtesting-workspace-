export interface Timeframe {
  id: string;
  label: string;
  seconds: number;
}

export const TIMEFRAMES: Timeframe[] = [
  { id: '1m', label: '1m', seconds: 60 },
  { id: '5m', label: '5m', seconds: 300 },
  { id: '15m', label: '15m', seconds: 900 },
  { id: '30m', label: '30m', seconds: 1800 },
  { id: '1H', label: '1H', seconds: 3600 },
  { id: '2H', label: '2H', seconds: 7200 },
  { id: '3H', label: '3H', seconds: 10800 },
  { id: '4H', label: '4H', seconds: 14400 },
  { id: '1D', label: '1D', seconds: 86400 },
  { id: '1W', label: '1W', seconds: 604800 },
];

export function findTimeframe(id: string): Timeframe | undefined {
  return TIMEFRAMES.find(tf => tf.id === id);
}

export function findTimeframeOrDefault(id: string): Timeframe {
  return findTimeframe(id) ?? TIMEFRAMES[2];
}
