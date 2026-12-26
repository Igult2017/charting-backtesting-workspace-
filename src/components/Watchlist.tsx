interface WatchlistRow {
  id: string;
  name: string;
  category: string;
  bid: number;
  ask: number;
  chgPct: number;
  active: boolean;
  onClick: () => void;
}

interface WatchlistProps {
  rows: WatchlistRow[];
  activeSymbol: { name: string; desc: string; digits: number; dayLow: number; dayHigh: number; w52Low: number; w52High: number; base: number };
  quote: { bid: number; ask: number; open: number };
}

export default function Watchlist({ rows, activeSymbol, quote }: WatchlistProps) {
  const chgPct = quote.open ? ((quote.bid - quote.open) / quote.open) * 100 : 0;
  const pos = Math.max(5, Math.min(100, ((quote.bid - activeSymbol.dayLow) / (activeSymbol.dayHigh - activeSymbol.dayLow)) * 100));

  return (
    <aside className="w-[280px] border-l flex flex-col shrink-0 overflow-hidden" style={{ backgroundColor: '#11151f', borderColor: '#1f2633' }}>
      <div className="h-[34px] grid grid-cols-3 border-b shrink-0" style={{ borderColor: '#1f2633' }}>
        {['Watchlist', 'Objects', 'Alerts'].map((label, i) => (
          <button key={label} className="text-[11px] font-semibold border-b-2 cursor-pointer" style={{ borderColor: i === 0 ? '#2962ff' : 'transparent', color: i === 0 ? '#e2e8f0' : '#78849a' }}>{label}</button>
        ))}
      </div>
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="grid grid-cols-4 px-2.5 py-1.5 text-[10px] font-semibold border-b" style={{ borderColor: '#1f2633', color: '#78849a' }}>
          <span>Symbol</span><span className="text-right">Bid</span><span className="text-right">Ask</span><span className="text-right">Chg %</span>
        </div>
        <div className="flex-1 overflow-y-auto">
          {rows.map(row => (
            <div key={row.id} onClick={row.onClick} className="grid grid-cols-4 items-center px-2.5 py-2 text-[11px] border-b cursor-pointer" style={{ borderBottomColor: '#1f2633', backgroundColor: row.active ? '#151b28' : 'transparent', borderLeftWidth: '2px', borderLeftStyle: 'solid', borderLeftColor: row.active ? '#2962ff' : 'transparent' }}>
              <div className="font-semibold truncate" style={{ color: '#e2e8f0' }}>{row.name}</div>
              <div className="text-right font-medium" style={{ color: '#e2e8f0' }}>{row.bid.toFixed(5)}</div>
              <div className="text-right" style={{ color: '#78849a' }}>{row.ask.toFixed(5)}</div>
              <div className="text-right font-semibold" style={{ color: chgPct >= 0 ? '#089981' : '#f23645' }}>{chgPct >= 0 ? '+' : ''}{chgPct.toFixed(2)}%</div>
            </div>
          ))}
        </div>
        <div className="border-t p-3 shrink-0" style={{ borderColor: '#1f2633', backgroundColor: '#0b0e14' }}>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold" style={{ color: '#e2e8f0' }}>{activeSymbol.name}</span>
            <span className="text-[10px]" style={{ color: '#78849a' }}>{activeSymbol.desc}</span>
          </div>
          <div className="mb-2.5">
            <div className="flex justify-between text-[10px] mb-1" style={{ color: '#78849a' }}>
              <span>Day Range</span>
              <span>{activeSymbol.dayLow.toFixed(activeSymbol.digits)} – {activeSymbol.dayHigh.toFixed(activeSymbol.digits)}</span>
            </div>
            <div className="h-1.5 w-full relative" style={{ backgroundColor: '#1f2633' }}>
              <div className="h-full absolute top-0" style={{ left: '0%', width: `${pos}%`, backgroundColor: '#2962ff' }} />
            </div>
          </div>
          <div className="flex justify-between text-[10px] mb-3 pb-2 border-b" style={{ borderColor: '#1f2633', color: '#78849a' }}>
            <span>52W Range</span>
            <span style={{ color: '#e2e8f0' }}>{activeSymbol.w52Low.toFixed(activeSymbol.digits)} – {activeSymbol.w52High.toFixed(activeSymbol.digits)}</span>
          </div>
          <div className="text-[10px] uppercase tracking-wider font-semibold mb-1.5" style={{ color: '#78849a' }}>Quick Market Order</div>
          <div className="grid grid-cols-3 gap-1.5 mb-2">
            <div><label className="text-[9px] block mb-0.5" style={{ color: '#78849a' }}>Lots</label><input type="number" step="0.1" min="0.01" defaultValue={1} className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: '#11151f', borderColor: '#1f2633', color: '#e2e8f0' }} /></div>
            <div><label className="text-[9px] block mb-0.5" style={{ color: '#78849a' }}>SL Price</label><input type="text" placeholder="Auto" className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: '#11151f', borderColor: '#1f2633', color: '#e2e8f0' }} /></div>
            <div><label className="text-[9px] block mb-0.5" style={{ color: '#78849a' }}>TP Price</label><input type="text" placeholder="Auto" className="w-full px-1.5 py-1 text-xs border outline-none" style={{ backgroundColor: '#11151f', borderColor: '#1f2633', color: '#e2e8f0' }} /></div>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button className="py-1.5 text-xs font-bold cursor-pointer hover:opacity-90" style={{ backgroundColor: '#f23645', color: '#fff' }}>SELL MARKET</button>
            <button className="py-1.5 text-xs font-bold cursor-pointer hover:opacity-90" style={{ backgroundColor: '#089981', color: '#fff' }}>BUY MARKET</button>
          </div>
        </div>
      </div>
    </aside>
  );
}
