# Multi-Chart Synchronized Replay Feature Plan

## Overview
Enable multiple charts (2-4) on the same instrument with different timeframes, synchronized replay, and per-chart indicators.

## Architecture

### 1. Vela Layout Configuration
- Use Vela's native multi-chart layout system (`layout: '2x2'`, `'3'`, `'4'`, etc.)
- Each cell = independent chart with own timeframe, indicators, drawings
- All cells share the same symbol/data source

### 2. Synchronized Replay
- Single "Master Replay" button in topbar controls ALL cells
- When replay starts: all cells begin from their respective bar at the same timestamp
- Replay speed controlled globally
- Pause/Step/Stop affects all cells simultaneously

### 3. Per-Cell Configuration
- Each cell: own timeframe (4H, 30m, 15m, 5m)
- Each cell: own indicator set (EMA on chart 1, CVD on chart 2, etc.)
- Each cell: own drawings, style, settings
- Cells persist independently in Vela state

## Implementation Plan

### Phase 1: VelaWorkspace Multi-Cell Setup
- [ ] Update VelaWorkspaceOptions to support multiple cells
- [ ] Configure layout options: '2' (horizontal), '3' (vertical), '4' (2x2 grid), '2x2', '1x3', etc.
- [ ] Each cell gets: unique id, symbol, timeframe, priceStyle, indicators
- [ ] All cells share same data source (bars) but filtered by timeframe

### Phase 2: Data Synchronization
- [ ] Load bars once for highest timeframe (e.g., 5m)
- [ ] Resample for higher timeframes (15m, 30m, 4H) OR load separate datasets
- [ ] Ensure timestamp alignment across cells for synchronized replay

### Phase 3: Synchronized Replay Engine
- [ ] Add global replay state to VelaWorkspace
- [ ] Register "Master Replay" action in topbar (single button controls all cells)
- [ ] On replay start: call `cell.chart.replay.start()` on ALL cells simultaneously
- [ ] On pause/step/stop: call on ALL cells simultaneously
- [ ] Replay speed: global setting applied to all cells

### Phase 4: Per-Cell Indicators
- [ ] Each cell maintains own indicator list via Vela's native indicator picker
- [ ] Indicators added via topbar "indicators" button target active cell
- [ ] Persistence: Vela's native state includes per-cell indicators

### Phase 5: Layout Selector UI
- [ ] Add layout selector to topbar or floating panel
- [ ] Options: Single, 2x1, 1x2, 2x2, 1x3, 3x1, 4 (grid)
- [ ] On layout change: reconfigure cells, preserve data

### Phase 6: Timeframe Presets per Layout
- [ ] Default timeframe sets per layout:
  - 2x2: [4H, 30m, 15m, 5m]
  - 1x3: [4H, 1H, 15m]
  - 2x1: [1H, 15m]
- [ ] User can override per cell via timeframe picker

## Vela API References

### Layout Options
```ts
layout: '4' | '2x2' | '3' | '2' | '1x3' | '3x1' | { cols: 2, rows: 2 }
```

### Cell Configuration
```ts
cells: {
  main: { symbol: 'BTCUSD', timeframe: '4H', priceStyle: 'candles', data: [...] },
  cell2: { symbol: 'BTCUSD', timeframe: '30m', priceStyle: 'candles', data: [...] },
  cell3: { symbol: 'BTCUSD', timeframe: '15m', priceStyle: 'candles', data: [...] },
  cell4: { symbol: 'BTCUSD', timeframe: '5m', priceStyle: 'candles', data: [...] },
}
```

### Replay Synchronization
```ts
// Start replay on all cells
Object.values(ws.cells).forEach(cell => {
  cell.chart.replay.start({ from: timestamp });
});

// Pause all
Object.values(ws.cells).forEach(cell => cell.chart.replay.pause());

// Step all
Object.values(ws.cells).forEach(cell => cell.chart.replay.step());

// Stop all
Object.values(ws.cells).forEach(cell => cell.chart.replay.stop());
```

### Available Cells
```ts
const cells = ws.cells(); // Map<string, Cell>
ws.cell('main'); // Get specific cell
ws.cell('cell2');
```

## Data Strategy

### Option A: Single High-Res Dataset (Recommended)
- Load 5m bars once
- Resample to 15m, 30m, 1H, 4H using Vela's internal aggregation
- Pros: Single data load, perfect alignment
- Cons: Vela may not expose resampling API

### Option B: Separate Datasets
- Load separate CSV/JSONL for each timeframe
- Ensure timestamp alignment
- Pros: Full control, exact data
- Cons: Multiple loads, potential drift

## Persistence
- Vela's `getState()` / `applyState()` handles multi-cell state automatically
- Includes: layout, per-cell timeframe, indicators, drawings, replay position
- Our custom state (symbol, replay speed) stored separately

## UI Additions

### Topbar Actions (via registerWidgetAction)
1. **Layout Selector** - Dropdown: Single / 2x2 / 1x3 / 2x1 / 3x1 / 4
2. **Master Replay** - Play/Pause/Step/Stop (controls all cells)
3. **Replay Speed** - Global speed control

### Floating Panel (optional)
- Per-cell timeframe override
- Quick indicator preset per cell

## Testing Checklist
- [ ] 2x2 layout loads with 4 cells
- [ ] Each cell shows correct timeframe
- [ ] Master Replay starts all cells simultaneously
- [ ] Pause/Step/Stop works on all cells
- [ ] Different indicators per cell (EMA on cell1, CVD on cell2)
- [ ] Layout switch preserves data
- [ ] State persistence works (refresh browser)
- [ ] Replay speed affects all cells equally
- [ ] Timestamp alignment verified across cells

## Estimated Effort
- Phase 1-2: 2-3 hours (layout + data)
- Phase 3: 2-3 hours (sync replay)
- Phase 4: 1 hour (indicators work natively)
- Phase 5-6: 2 hours (UI + presets)
- **Total: ~7-9 hours**