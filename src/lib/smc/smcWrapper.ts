// src/lib/smc/smcWrapper.ts - Simple wrapper for smart-money-concepts library

import { SmartMoneyConcepts } from 'smart-money-concepts';

// SMC Engine Instance Manager
class SMCEngineManager {
  private engines = new Map<string, SmartMoneyConcepts>();

  getEngine(symbol: string): SmartMoneyConcepts {
    let engine = this.engines.get(symbol);
    if (!engine) {
      engine = new SmartMoneyConcepts();
      this.engines.set(symbol, engine);
    }
    return engine;
  }

  removeEngine(symbol: string): void {
    const engine = this.engines.get(symbol);
    if (engine) {
      engine.clearAllData();
      this.engines.delete(symbol);
    }
  }

  clearAll(): void {
    for (const engine of this.engines.values()) {
      engine.clearAllData();
    }
    this.engines.clear();
  }
}

export const smcEngineManager = new SMCEngineManager();

export class SMCWrapper {
  private engines = new Map<string, { engine: any }>();

  getEngine(symbol: string) {
    let entry = this.engines.get(symbol);
    if (!entry) {
      const engine = new SmartMoneyConcepts();
      entry = { engine };
      this.engines.set(symbol, entry);
    }
    return entry;
  }

  // Feed bars to SMC engine
  update(symbol: string, bars: { high: number; low: number; open: number; close: number; time: number; volume?: number }[]) {
    const entry = this.getEngine(symbol);
    const alerts: any[] = [];
    
    for (const bar of bars) {
      const alert = entry.engine.update(bar.high, bar.low, bar.open, bar.close, bar.time, bar.volume);
      alerts.push(alert);
    }
    return alerts;
  }

  // Update last bar (for real-time updates)
  updateLastBar(symbol: string, bar: { high: number; low: number; open: number; close: number; time: number; volume?: number }) {
    const entry = this.getEngine(symbol);
    return entry.engine.updateLastBar(bar.high, bar.low, bar.open, bar.close, bar.time, bar.volume);
  }

  // Bulk update for backtesting
  updateBulk(symbol: string, bars: { high: number; low: number; open: number; close: number; time: number; volume: number }[]) {
    const entry = this.getEngine(symbol);
    return entry.engine.updateBulk(bars);
  }

  // Get full SMC data for a symbol
  getFullData(symbol: string) {
    const entry = this.engines.get(symbol);
    if (!entry) return null;
    
    const engine = entry.engine;
    const debugInfo = engine.getDebugInfo();
    
    return debugInfo;
  }

  // Get Order Blocks for a symbol
  getOrderBlocks(symbol: string) {
    const entry = this.engines.get(symbol);
    if (!entry) return null;
    return entry.engine.getOrderBlocks();
  }

  // Get Fair Value Gaps
  getFairValueGaps(symbol: string) {
    const entry = this.engines.get(symbol);
    if (!entry) return null;
    return entry.engine.fairValueGaps;
  }

  // Get Liquidity Grabs
  getLiquidityGrabs(symbol: string, limit?: number) {
    const entry = this.engines.get(symbol);
    if (!entry) return null;
    return entry.engine.getLiquidityGrabs(limit);
  }

  // Get Market Maker Analysis
  getMarketMakerAnalysis(symbol: string) {
    const entry = this.engines.get(symbol);
    if (!entry) return null;
    return entry.engine.getMarketMakerAnalysis();
  }

  // Get Order Flow Signals
  getOrderFlowSignals(symbol: string, limit?: number) {
    const entry = this.engines.get(symbol);
    if (!entry) return null;
    return entry.engine.getOrderFlowSignals(limit);
  }

  // Get Liquidity Grabs
  getLiquidityGrabsData(symbol: string, limit?: number) {
    const entry = this.engines.get(symbol);
    if (!entry) return null;
    return entry.engine.getLiquidityGrabs(limit);
  }

  // Get Trend Bias
  getTrendBias(symbol: string) {
    const entry = this.engines.get(symbol);
    if (!entry) return null;
    return entry.engine.getTrendBias();
  }

  // Get Internal Bias
  getInternalBias(symbol: string) {
    const entry = this.engines.get(symbol);
    if (!entry) return null;
    return entry.engine.getInternalBias();
  }

  // Get Current Zone
  getCurrentZone(symbol: string, price?: number) {
    const entry = this.engines.get(symbol);
    if (!entry) return null;
    return entry.engine.getCurrentZone(price);
  }

  // Get Confluence Score
  getConfluenceScore(symbol: string) {
    const entry = this.engines.get(symbol);
    if (!entry) return null;
    return entry.engine.getDebugInfo().confluence.score;
  }

  // Get Alerts
  getAlerts(symbol: string) {
    const entry = this.engines.get(symbol);
    if (!entry) return null;
    return entry.engine.getAlerts();
  }

  // Get Order Blocks
  getOrderBlocksData(symbol: string) {
    const entry = this.engines.get(symbol);
    if (!entry) return null;
    return entry.engine.getOrderBlocks();
  }

  // Get Fair Value Gaps
  getFairValueGapsData(symbol: string) {
    const entry = this.engines.get(symbol);
    if (!entry) return null;
    return entry.engine.fairValueGaps;
  }

  // Clear data for a symbol
  clear(symbol: string): void {
    const entry = this.engines.get(symbol);
    if (entry) {
      entry.engine.clearAllData();
      this.engines.delete(symbol);
    }
  }

  // Clear all
  clearAll(): void {
    for (const entry of this.engines.values()) {
      entry.engine.clearAllData();
    }
    this.engines.clear();
  }
}

export const smcWrapper = new SMCWrapper();