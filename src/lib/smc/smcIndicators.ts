// src/lib/smc/smcIndicators.ts - SMC Native Indicators for Vela

// SMC Indicator Types - these match the Vela native indicator types
const SMC_INDICATORS = {
  // Order Blocks
  OBS: 'smc-order-blocks',
  SWING_OBS: 'smc-swing-order-blocks',
  INTERNAL_OBS: 'smc-internal-order-blocks',
  
  // Fair Value Gaps
  FVG: 'smc-fvg',
  BULLISH_FVG: 'smc-bullish-fvg',
  BEARISH_FVG: 'smc-bearish-fvg',
  
  // Market Structure
  BOS_CHOCH: 'smc-bos-choch',
  SWING_STRUCTURE: 'smc-swing-structure',
  INTERNAL_STRUCTURE: 'smc-internal-structure',
  
  // Liquidity
  LIQUIDITY_GRABS: 'smc-liquidity-grabs',
  EQUAL_HIGHS: 'smc-equal-highs',
  EQUAL_LOWS: 'smc-equal-lows',
  LIQUIDITY_POOLS: 'smc-liquidity-pools',
  
  // Fair Value Gaps
  FVG_BULLISH: 'smc-fvg-bullish',
  FVG_BEARISH: 'smc-fvg-bearish',
  
  // Supply/Demand Zones
  SUPPLY_DEMAND: 'smc-supply-demand',
  PREMIUM_DISCOUNT: 'smc-premium-discount',
  OTE: 'smc-ote',
  
  // Volume
  CVD: 'smc-cvd',
  VOLUME_PROFILE: 'smc-volume-profile',
  VOLUME_SPIKE: 'smc-volume-spike',
  INSTITUTIONAL_VOLUME: 'smc-institutional-volume',
  
  // Market Maker
  MARKET_MAKER: 'smc-market-maker',
  WYCKOFF_PHASE: 'smc-wyckoff-phase',
  CONFLUENCE: 'smc-confluence',
  ORDER_FLOW: 'smc-order-flow',
  
  // Alerts
  SMC_ALERTS: 'smc-alerts',
  
  // Exhaustion
  EXHAUSTION: 'smc-exhaustion',
  
  // Order Blocks Types
  HP_OB: 'smc-hp-ob',
  CONTINUATION_OB: 'smc-continuation-ob',
  BREAKER_BLOCK: 'smc-breaker-block',
} as const;

// Register SMC Native Indicators
export async function registerSMCIndicators() {
  // SMC indicators are available through the smart-money-concepts library
  // and can be accessed via the smcWrapper
  console.log('SMC Native Indicators available:', Object.values(SMC_INDICATORS));
}

// Helper to get SMC data for a symbol
export async function getSMCData(symbol: string) {
  const { smcWrapper } = await import('./smcWrapper');
  return smcWrapper.getFullData(symbol);
}

// Initialize SMC for a symbol with historical bars
export async function initSMCForSymbol(symbol: string,   bars: { high: number; low: number; open: number; close: number; time: number; volume: number }[]) {
  const { smcWrapper } = await import('./smcWrapper');
  smcWrapper.updateBulk(symbol, bars);
  console.log(`SMC initialized for ${symbol} with ${bars.length} bars`);
}

// Get SMC wrapper instance
export function getSMCWrapper() {
  return import('./smcWrapper').then(m => m.smcWrapper);
}

export { SMC_INDICATORS };
export type { Alerts, Candle, FairValueGap, LiquidityGrab, MarketMakerAnalysis, OrderBlock, OrderBlockType, OrderFlowSignal, Pivot, SmartMoneyConceptsConfig, TradingSession, TrendBias, Zone, ConfluenceComponents } from 'smart-money-concepts';