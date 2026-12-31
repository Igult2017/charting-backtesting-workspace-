# Correlation Backtesting Feature Plan

## Overview
Enable backtesting correlation between 2 (or more) correlated pairs on the same timeframe with synchronized replay.

## Requirements
1. **Layout**: 2 charts side by side (2×1 horizontal) with same timeframe
2. **Symbols**: Each chart shows a different symbol (e.g., EURUSD + GBPUSD)
3. **Sync Replay**: Both charts replay simultaneously from same timestamp
4. **Indicators**: Per-chart indicators for correlation analysis
4. **Correlation Metrics**: Show correlation coefficient, rolling correlation, etc.

## Architecture

### Layout Preset: "correlation-2"
- 2 cells horizontal (2×1 layout)
- Same timeframe for both cells
- Different symbols per cell
- Shared replay controls

### Data Loading
- Load base timeframe bars for both symbols
- Primary symbol = first cell symbol
- Secondary symbol = user-selected correlated pair
- Both use same base timeframe (e.g., 5m)

### Correlation Analysis Panel
- Pearson correlation coefficient (real-time during replay)
- Rolling correlation window (e.g., 50 bars)
- Scatter plot of returns
- Covariance matrix

## Implementation Plan

### Phase 1: Correlation Layout & Multi-Symbol Support
- [ ] Add "correlation-2" layout preset (2×1 horizontal)
- [ ] Support different symbols per cell
- [ ] Load bars for multiple symbols
- [ ] UI to select secondary symbol for correlation

### Phase 2: Synchronized Replay (Already works - just need multi-symbol)
- [ ] Ensure replay starts both cells simultaneously
- [ ] Same timestamp alignment across symbols

### Phase 3: Correlation Analysis Panel
- [ ] Real-time correlation coefficient
- [ ] Rolling correlation chart
- [ ] Returns scatter plot
- [ ] Correlation heatmap for multiple pairs

### Phase 4: UI Integration
- [ ] Add "Correlation" layout to layout selector
- [ ] Symbol pair selector in topbar or floating panel
- [ ] Correlation metrics display

## Vela API Changes Needed
```ts
// Cell config with symbol override
cells: {
  main: { symbol: 'EURUSD', timeframe: '15m', ... },
  cell2: { symbol: 'GBPUSD', timeframe: '15m', ... },
}
```

## Correlation Calculation
```ts
function calculateCorrelation(returns1: number[], returns2: number[]): number {
  const n = Math.min(returns1.length, returns2.length);
  const mean1 = returns1.slice(-n).reduce((a, b) => a + b, 0) / n;
  const mean2 = returns2.slice(-n).reduce((a, b) => a + b, 0) / n;
  let cov = 0, var1 = 0, var2 = 0;
  for (let i = 0; i < n; i++) {
    const d1 = returns1[returns1.length - n + i] - mean1;
    const d2 = returns2[returns2.length - n + i] - mean2;
    cov += d1 * d2;
    var1 += d1 * d1;
    var2 += d2 * d2;
  }
  return cov / Math.sqrt(var1 * var2);
}
```

## Estimated Effort
- Phase 1-2: 2-3 hours (layout + multi-symbol data)
- Phase 3: 2-3 hours (correlation analytics)
- Phase 4: 1-2 hours (UI integration)
- **Total: ~5-8 hours**