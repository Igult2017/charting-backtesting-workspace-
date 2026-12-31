//! src/lib/strategy/types.ts - Strategy DSL types
//!
//! Defines the strategy definition format, signal types, and evaluation
//! context used by the strategy engine. The strategy produces SIGNALS
//! (not trades) - the existing bt-core/backtest engine handles position
//! management, SL/TP, commissions, and equity tracking.

export type Side = 'BUY' | 'SELL';

export type Operator = '>' | '<' | '>=' | '<=' | '==' | 'crosses_above' | 'crosses_below';

export interface Rule {
  /** Field name to evaluate (e.g. 'close', 'ema_fast', 'ema_slow', 'rsi', 'volume') */
  field: string;
  /** Comparison operator */
  operator: Operator;
  /** Value to compare against - can be a number literal or a field name string */
  value: number | string;
}

export interface RuleGroup {
  id: string;
  operator: 'AND' | 'OR';
  rules: Rule[];
}

export interface RiskRules {
  lots: number;
  stopLossPips: number | null;
  takeProfitPips: number | null;
}

export interface StrategyParam {
  name: string;
  type: 'number' | 'integer';
  min: number;
  max: number;
  step: number;
  default: number;
}

export interface Strategy {
  id: string;
  name: string;
  description: string;
  version: string;
  createdAt: string;
  updatedAt: string;
  /** Rule group evaluated at bar close to generate entry signals */
  entry: RuleGroup;
  /** Rule group evaluated at bar close to generate exit signals */
  exit: RuleGroup;
  /** Risk management parameters */
  risk: RiskRules;
  /** Tunable parameters for sweep/optimization */
  parameters: StrategyParam[];
}

export interface StrategySignal {
  side: Side | null;      // null means no signal
  lots: number;
  stopLossPips: number | null;
  takeProfitPips: number | null;
  reason: string;         // human-readable reason for the signal
  time_ms: number;        // timestamp of the bar that generated this signal
}

export interface BarContext {
  bar: {
    time_ms: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  };
  prevBar: {
    time_ms: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  } | null;
  /** Pre-computed indicator values keyed by name */
  indicators: Record<string, number | null>;
  /** Current position if any */
  position: {
    side: Side;
    entry: number;
    lots: number;
  } | null;
  /** Equity and balance for risk-based sizing */
  equity: number;
  balance: number;
}
