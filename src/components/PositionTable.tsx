interface Position {
  id: string;
  symbolId: string;
  side: 'BUY' | 'SELL';
  lots: number;
  entry: number;
  sl: number;
  tp: number;
  time: number;
}

interface PositionTableProps {
  positions: Position[];
  symbols: Record<string, { name: string; digits: number; contractSize: number }>;
  quotes: Record<string, { bid: number; ask: number }>;
  onClose: (pos: Position) => void;
  theme: { bull: string; bear: string; muted: string; text: string; border: string; panelAlt: string };
}

export default function PositionTable({ positions, symbols, quotes, onClose, theme }: PositionTableProps) {
  return (
    <table className="w-full text-[11px] border-collapse">
      <thead>
        <tr className="border-b text-left sticky top-0" style={{ borderColor: theme.border, backgroundColor: theme.panelAlt, color: theme.muted }}>
          <th className="py-1.5 px-3 font-semibold">Symbol</th>
          <th className="py-1.5 px-2 font-semibold">Side</th>
          <th className="py-1.5 px-2 font-semibold">Lots</th>
          <th className="py-1.5 px-2 font-semibold">Entry</th>
          <th className="py-1.5 px-2 font-semibold">Current</th>
          <th className="py-1.5 px-2 font-semibold">SL / TP</th>
          <th className="py-1.5 px-2 font-semibold text-right">Floating P&L</th>
          <th className="py-1.5 px-3 font-semibold text-right">Action</th>
        </tr>
      </thead>
      <tbody>
        {positions.length === 0 ? (
          <tr><td colSpan={8} className="text-center py-6" style={{ color: theme.muted }}>No open positions</td></tr>
        ) : positions.map(pos => {
          const sym = symbols[pos.symbolId] || { name: pos.symbolId, digits: 5, contractSize: 100000 };
          const q = quotes[pos.symbolId] || { bid: 0, ask: 0 };
          const cur = pos.side === 'BUY' ? q.bid : q.ask;
          const diff = pos.side === 'BUY' ? cur - pos.entry : pos.entry - cur;
          const pnl = diff * sym.contractSize * pos.lots;
          const risk = Math.abs(pos.entry - pos.sl) * sym.contractSize * pos.lots;
          const rMult = risk > 0 ? pnl / risk : 0;
          return (
            <tr key={pos.id} className="border-b" style={{ borderColor: theme.border }}>
              <td className="py-1.5 px-3 font-semibold" style={{ color: theme.text }}>{sym.name}</td>
              <td className="py-1.5 px-2 font-bold" style={{ color: pos.side === 'BUY' ? theme.bull : theme.bear }}>{pos.side}</td>
              <td className="py-1.5 px-2">{pos.lots.toFixed(2)}</td>
              <td className="py-1.5 px-2">{pos.entry.toFixed(sym.digits)}</td>
              <td className="py-1.5 px-2">{cur.toFixed(sym.digits)}</td>
              <td className="py-1.5 px-2" style={{ color: theme.muted }}>{pos.sl.toFixed(sym.digits)} / {pos.tp.toFixed(sym.digits)}</td>
              <td className="py-1.5 px-2 text-right font-semibold" style={{ color: pnl >= 0 ? theme.bull : theme.bear }}>
                {pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)} ({rMult >= 0 ? '+' : ''}${rMult.toFixed(2)}R)
              </td>
              <td className="py-1.5 px-3 text-right">
                <button onClick={() => onClose(pos)} className="px-2 py-0.5 text-[10px] font-semibold border cursor-pointer hover:opacity-80" style={{ borderColor: theme.border, color: theme.text }}>
                  Close
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
