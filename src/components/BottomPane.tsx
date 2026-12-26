interface BottomPaneProps {
  open: boolean;
  onToggle: () => void;
  tab: 'rsi' | 'positions' | 'history' | 'notes';
  onTabChange: (id: string) => void;
  theme: { panel: string; border: string; muted: string; text: string; accent: string; bull: string };
}

export default function BottomPane({ open, onToggle, tab, onTabChange, theme }: BottomPaneProps) {
  const tabs = [
    { id: 'rsi', label: 'RSI (14)' },
    { id: 'positions', label: 'Open Positions' },
    { id: 'history', label: 'Order History' },
    { id: 'notes', label: 'Trading Notes' },
  ];

  return (
    <div className="border-t shrink-0 flex flex-col" style={{ borderColor: theme.border, backgroundColor: theme.panel }}>
      <div className="h-[36px] flex items-center justify-between px-2 border-b" style={{ borderColor: theme.border }}>
        <div className="flex items-center gap-1 h-full">
          {tabs.map(t => {
            const active = tab === t.id && open;
            return (
              <button key={t.id} onClick={() => onTabChange(t.id)} className="px-3 h-full text-xs font-semibold border-b-2 cursor-pointer" style={{ borderColor: active ? theme.accent : 'transparent', color: active ? theme.text : theme.muted }}>
                {t.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <button onClick={onToggle} className="p-1 cursor-pointer" style={{ color: theme.muted }} title={open ? 'Collapse bottom pane' : 'Expand bottom pane'}>
            {open ? <span style={{ width: 10, height: 2, backgroundColor: theme.muted, borderRadius: 1 }} /> : <span style={{ width: 2, height: 10, backgroundColor: theme.muted, borderRadius: 1 }} />}
          </button>
        </div>
      </div>
      {open && (
        <div className="h-[135px] overflow-auto">
          {tab === 'rsi' && (
            <div className="w-full h-full relative">
              <canvas className="w-full h-full block" />
              <div className="absolute top-1 left-2 text-[11px] font-semibold" style={{ color: '#a855f7' }}>RSI 14 close: --</div>
            </div>
          )}
          {tab === 'positions' && <div className="p-2" style={{ color: theme.muted }}>Positions table rendered in right sidebar.</div>}
          {tab === 'history' && <div className="p-2" style={{ color: theme.muted }}>Order history coming soon.</div>}
          {tab === 'notes' && (
            <textarea defaultValue="London Session Plan:\n- Watching EUR/USD 1.0815 - 1.0828 bullish OB for continuation.\n- Avoid over-leveraging ahead of NY open volatility." className="w-full h-full p-3 text-sm bg-transparent outline-none resize-none leading-relaxed" style={{ color: theme.text }} placeholder="Write your session plan & trade journal notes here..." />
          )}
        </div>
      )}
      <div className="h-[26px] px-3 border-t flex items-center justify-between text-[11px] font-medium" style={{ borderColor: theme.border, color: theme.muted }}>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 inline-block" style={{ backgroundColor: theme.bull }} />
            <span className="font-semibold" style={{ color: theme.bull }}>LIVE FEED</span>
          </span>
          <span>London UTC: --:--</span>
        </div>
        <div className="flex items-center gap-3">
          <button className="flex items-center gap-1 cursor-pointer hover:opacity-80" style={{ color: theme.text }}>
            <span style={{ display: 'inline-block', width: 10, height: 10, border: `1px solid ${theme.muted}`, borderRadius: 2, transform: 'rotate(45deg)' }} />
            <span>Reset View</span>
          </button>
        </div>
      </div>
    </div>
  );
}
