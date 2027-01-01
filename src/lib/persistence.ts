//! src/lib/persistence.ts - IndexedDB persistence layer for workspace state
//!
//! Provides durable storage for:
//! - Workspace UI state (theme, symbols, timeframe, indicators, drawing tools)
//! - Imported bar data (CSV)
//! - Tick data (order-flow)
//! - Backtest results
//! - Data manifests/provenance
//!
//! Uses IndexedDB via native IndexedDB API (no external dep).
//! All operations are promise-based and gracefully degrade if IndexedDB is unavailable.

export interface WorkspaceState {
  themeMode: 'dark' | 'light';
  activeSymbolId: string;
  activeTfId: string;
  chartStyle: 'candles' | 'hollow' | 'line' | 'area';
  activeIndicators: string[];
  magnetMode: boolean;
  slippage: number;
  commissionPerLot: number;
  replaySpeed: number;
  sidebarTab: 'watchlist' | 'objects' | 'alerts';
  rightSidebarOpen: boolean;
  bottomPaneOpen: boolean;
  bottomTab: 'rsi' | 'positions' | 'history' | 'notes';
  activeLayout: string;
  riskSettings: RiskSettings;
  secondarySymbolId: string;
  secondarySymbolId2: string;
  secondarySymbolId3: string;
}

export interface RiskSettings {
  riskPerTradePct: number;
  startingBalance: number;
  lotSize: number;
  stopLossPips: number;
  takeProfitPips: number;
  takeProfit2Pips?: number;
  takeProfit3Pips?: number;
  maxOpenTrades: number;
  riskPerTradeMode: 'fixed' | 'pct';
  orderType: 'market' | 'limit' | 'stop';
  trailingStopPips?: number;
  trailingStopTriggerPips?: number;
}

export const DEFAULT_RISK_SETTINGS: RiskSettings = {
  riskPerTradePct: 1.0,
  startingBalance: 10000,
  lotSize: 0.1,
  stopLossPips: 20,
  takeProfitPips: 40,
  takeProfit2Pips: 80,
  takeProfit3Pips: 120,
  maxOpenTrades: 1,
  riskPerTradeMode: 'pct',
  orderType: 'market',
  trailingStopPips: 0,
  trailingStopTriggerPips: 0,
};

export interface PersistedData {
  workspace: WorkspaceState;
  importedBars?: Candle[];
  ticks?: OrderFlowTick[];
  backtestResult?: BacktestResult;
  dataManifest?: DataManifest;
}

import type { Candle } from '../components/Chart';
import type { OrderFlowTick } from './orderflow/types';
import type { BacktestResult } from './backtest';
export type { BacktestResult } from './backtest';
import type { DataManifest } from './dataQuality';

const DB_NAME = 'dtb-backtesting';
const DB_VERSION = 1;
const STORE_NAME = 'workspace';

const request = indexedDB.open(DB_NAME, DB_VERSION);

request.onupgradeneeded = () => {
  const db = request.result;
  if (!db.objectStoreNames.contains(STORE_NAME)) {
    db.createObjectStore(STORE_NAME, { keyPath: 'key' });
  }
};

const dbPromise: Promise<IDBDatabase> = new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  request.onblocked = () => reject(new Error('blocked'));
});

async function getStore(mode: 'readonly' | 'readwrite' = 'readonly'): Promise<IDBObjectStore> {
  const db = await dbPromise;
  const tx = db.transaction(STORE_NAME, mode);
  return tx.objectStore(STORE_NAME);
}

/** Save the entire workspace state to IndexedDB. */
export async function saveWorkspace(state: WorkspaceState): Promise<void> {
  try {
    const store = await getStore('readwrite');
    await new Promise((resolve, reject) => {
      const req = store.put({ key: 'workspace', ...state });
      req.onsuccess = () => resolve(undefined);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to persist workspace state:', e);
  }
}

/** Load the workspace state from IndexedDB. Returns null if nothing stored. */
export async function importWorkspace(): Promise<WorkspaceState | null> {
  try {
    const store = await getStore('readonly');
    const req = store.get('workspace');
    return await new Promise((resolve, reject) => {
      req.onsuccess = () => {
        const result = req.result as PersistedData | undefined;
        resolve(result ? result.workspace : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to load workspace state:', e);
    return null;
  }
}

/** Export workspace state to IndexedDB. */
export async function exportWorkspace(state: WorkspaceState): Promise<void> {
  try {
    const store = await getStore('readwrite');
    await new Promise((resolve, reject) => {
      const req = store.put({ key: 'workspace', ...state });
      req.onsuccess = () => resolve(undefined);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to persist workspace state:', e);
  }
}

/** Import bars from IndexedDB. */
export async function importBars(): Promise<Candle[] | null> {
  try {
    const store = await getStore('readonly');
    const req = store.get('importedBars');
    return await new Promise((resolve, reject) => {
      req.onsuccess = () => {
        const result = req.result as { importedBars?: Candle[] } | undefined;
        resolve(result ? result.importedBars ?? null : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to import bars:', e);
    return null;
  }
}

/** Export bars to IndexedDB. */
export async function exportBars(bars: Candle[]): Promise<void> {
  try {
    const store = await getStore('readwrite');
    await new Promise((resolve, reject) => {
      const req = store.put({ key: 'importedBars', importedBars: bars as any });
      req.onsuccess = () => resolve(undefined);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to export bars:', e);
  }
}

/** Import ticks from IndexedDB. */
export async function importTicks(): Promise<OrderFlowTick[] | null> {
  try {
    const store = await getStore('readonly');
    const req = store.get('ticks');
    return await new Promise((resolve, reject) => {
      req.onsuccess = () => {
        const result = req.result as { ticks?: OrderFlowTick[] } | undefined;
        resolve(result ? result.ticks ?? null : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to import ticks:', e);
    return null;
  }
}

/** Export ticks to IndexedDB. */
export async function exportTicks(ticks: OrderFlowTick[]): Promise<void> {
  try {
    const store = await getStore('readwrite');
    await new Promise((resolve, reject) => {
      const req = store.put({ key: 'ticks', ticks: ticks as any });
      req.onsuccess = () => resolve(undefined);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to export ticks:', e);
  }
}

/** Import backtest result from IndexedDB. */
export async function importResult(): Promise<BacktestResult | null> {
  try {
    const store = await getStore('readonly');
    const req = store.get('backtestResult');
    return await new Promise((resolve, reject) => {
      req.onsuccess = () => {
        const result = req.result as { backtestResult?: BacktestResult } | undefined;
        resolve(result ? result.backtestResult ?? null : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to import result:', e);
    return null;
  }
}

/** Export backtest result to IndexedDB (stores as latest + adds to history). */
export async function exportResult(result: BacktestResult): Promise<void> {
  try {
    const store = await getStore('readwrite');
    // Store as latest
    await new Promise((resolve, reject) => {
      const req = store.put({ key: 'backtestResult', backtestResult: result as any });
      req.onsuccess = () => resolve(undefined);
      req.onerror = () => reject(req.error);
    });
    // Append to history
    const historyReq = store.get('backtestHistory');
    await new Promise((resolve, reject) => {
      historyReq.onsuccess = () => {
        const history = (historyReq.result as { history?: BacktestResult[] } | undefined)?.history ?? [];
        const newHistory = [result, ...history].slice(0, 100); // Keep last 100
        const putReq = store.put({ key: 'backtestHistory', history: newHistory });
        putReq.onsuccess = () => resolve(undefined);
        putReq.onerror = () => reject(putReq.error);
      };
      historyReq.onerror = () => reject(historyReq.error);
    });
  } catch (e) {
    console.warn('Failed to export result:', e);
  }
}

/** Import backtest history from IndexedDB. */
export async function importHistory(): Promise<BacktestResult[]> {
  try {
    const store = await getStore('readonly');
    const req = store.get('backtestHistory');
    return await new Promise((resolve, reject) => {
      req.onsuccess = () => {
        const result = req.result as { history?: BacktestResult[] } | undefined;
        resolve(result ? result.history ?? [] : []);
      };
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to import history:', e);
    return [];
  }
}

/** Clear backtest history. */
export async function clearHistory(): Promise<void> {
  try {
    const store = await getStore('readwrite');
    await new Promise((resolve, reject) => {
      const req = store.delete('backtestHistory');
      req.onsuccess = () => resolve(undefined);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to clear history:', e);
  }
}

/** Export backtest result to IndexedDB. */

/** Import manifest from IndexedDB. */
export async function importManifest(): Promise<DataManifest | null> {
  try {
    const store = await getStore('readonly');
    const req = store.get('dataManifest');
    return await new Promise((resolve, reject) => {
      req.onsuccess = () => {
        const result = req.result as { dataManifest?: DataManifest } | undefined;
        resolve(result ? result.dataManifest ?? null : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to import manifest:', e);
    return null;
  }
}

/** Export manifest to IndexedDB. */
export async function exportManifest(manifest: DataManifest): Promise<void> {
  try {
    const store = await getStore('readwrite');
    await new Promise((resolve, reject) => {
      const req = store.put({ key: 'dataManifest', dataManifest: manifest as any });
      req.onsuccess = () => resolve(undefined);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to export manifest:', e);
  }
}

/** Clear all persisted data. */
export async function clearAll(): Promise<void> {
  try {
    const store = await getStore('readwrite');
    await new Promise((resolve, reject) => {
      const req = store.clear();
      req.onsuccess = () => resolve(undefined);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to clear data:', e);
  }
}

/** Check if IndexedDB is available. */
export function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}
