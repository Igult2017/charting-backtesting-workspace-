//! src/data/news.ts - News event types for chart display

export interface NewsEvent {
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

export interface NewsEventWithColor extends NewsEvent {
  color: string;
}

export function getImpactColor(impact: string): string {
  switch (impact.toLowerCase()) {
    case 'high': return '#ef4444';   // red
    case 'medium': return '#f97316'; // orange
    case 'low': return '#eab308';    // yellow
    default: return '#6b7280';       // gray
  }
}

export function createNewsEventWithColor(event: NewsEvent): NewsEventWithColor {
  return {
    ...event,
    color: getImpactColor(event.impact)
  };
}