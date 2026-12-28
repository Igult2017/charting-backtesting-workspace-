// Order-flow data types adapted from the MIT-licensed orderflow-footprint
// calculations (src/lib/orderflow/vendorLib). JForex historical ticks are quote
// ticks: bid/ask volumes are available liquidity, not traded aggression.

import type {
  FootprintCandle,
  Imbalance,
  StackedImbalance,
} from './vendorLib/types';
import type { Absorption } from './vendorLib/absorption';
import type { CvdPoint } from './vendorLib/cvd';
import type { VolumeProfile } from './vendorLib/profile';

export type TickKind = 'quote' | 'trade';

export interface OrderFlowTick {
  timeMs: number;
  bid: number;
  ask: number;
  /** Available size at the bid (liquidity) or sell volume (trade tick). */
  bidVolume: number;
  /** Available size at the ask (liquidity) or buy volume (trade tick). */
  askVolume: number;
  kind: TickKind;
  /** Aggressor side for trade ticks; optional. */
  side?: 'BUY' | 'SELL';
  source: string;
  symbol?: string;
}

export interface ImbalanceEvent extends Imbalance {
  candleTime: number;
}

export interface StackedImbalanceEvent extends StackedImbalance {
  candleTime: number;
}

export interface ExhaustionEvent {
  index: number;
  time: number;
  price: number;
  side: 'bid' | 'ask';
  volume: number;
  multiple: number;
  confirmed: boolean;
}

export interface LiquidityLevel {
  price: number;
  bidVolume: number;
  askVolume: number;
  cumulativeBid: number;
  cumulativeAsk: number;
}

export interface LiquidityLadder {
  bestBid: number;
  bestAsk: number;
  mid: number;
  spread: number;
  rows: LiquidityLevel[];
  imbalance: number;
}

export interface HeatmapCell {
  timeStart: number;
  timeEnd: number;
  price: number;
  bidVolume: number;
  askVolume: number;
}

export interface LargeEvent {
  timeStart: number;
  timeEnd: number;
  priceStart: number;
  priceEnd: number;
  bidVolume: number;
  askVolume: number;
  volume: number;
  type: 'liquidity-spike' | 'price-move';
  score: number;
}

export interface OrderFlowResult {
  candles: FootprintCandle[];
  cvd: CvdPoint[];
  profile: VolumeProfile;
  imbalances: ImbalanceEvent[];
  stacks: StackedImbalanceEvent[];
  absorption: Absorption[];
  exhaustion: ExhaustionEvent[];
  depth: LiquidityLadder;
  heatmap: HeatmapCell[];
  events: LargeEvent[];
  warnings: string[];
  tickCount: number;
  candleCount: number;
}

export interface OrderFlowOptions {
  candleMs?: number;
  rowSize: number;
  imbalanceRatio?: number;
  minVolume?: number;
  stackedMinCount?: number;
  valueArea?: number;
  absorptionEdgeRows?: number;
  absorptionMultiple?: number;
  confirmBars?: number;
  exhaustionEdgeRows?: number;
  exhaustionMultiple?: number;
  exhaustionToleranceRows?: number;
  depthRows?: number;
  ladderLookbackTicks?: number;
  heatmapBucketMs?: number;
  eventBucketMs?: number;
  eventVolumeMultiplier?: number;
  maxTicks?: number;
}
