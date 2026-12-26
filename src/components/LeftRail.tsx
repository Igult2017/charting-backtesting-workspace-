import { Crosshair, TrendingUp, Minus, SlidersHorizontal, Square, ArrowUpRight, ArrowDownRight, Activity, Type, Ruler, ZoomIn, Magnet, Trash2 } from 'lucide-react';

const DRAWING_TOOLS = [
  { id: 'crosshair', label: 'Crosshair', icon: Crosshair },
  { id: 'trendline', label: 'Trend Line', icon: TrendingUp },
  { id: 'hline', label: 'Horizontal Line', icon: Minus },
  { id: 'fib', label: 'Fib Retracement', icon: SlidersHorizontal },
  { id: 'rect', label: 'Order Block / FVG', icon: Square },
  { id: 'long', label: 'Long Position', icon: ArrowUpRight },
  { id: 'short', label: 'Short Position', icon: ArrowDownRight },
  { id: 'brush', label: 'Brush', icon: Activity },
  { id: 'text', label: 'Text Note', icon: Type },
  { id: 'ruler', label: 'Measure Ruler', icon: Ruler },
  { id: 'zoom', label: 'Zoom In', icon: ZoomIn },
];

interface LeftRailProps {
  activeTool: string;
  onToolSelect: (id: string) => void;
  magnetMode: boolean;
  onMagnetToggle: () => void;
  onClearDrawings: () => void;
  theme: { panel: string; border: string; muted: string; text: string; accent: string; bull: string; bear: string };
}

export default function LeftRail({ activeTool, onToolSelect, magnetMode, onMagnetToggle, onClearDrawings, theme }: LeftRailProps) {
  return (
    <aside className="w-[44px] border-r flex flex-col items-center py-1.5 gap-1 shrink-0 overflow-y-auto" style={{ backgroundColor: theme.panel, borderColor: theme.border }}>
      {DRAWING_TOOLS.map(tool => {
        const Icon = tool.icon;
        const active = activeTool === tool.id;
        return (
          <button
            key={tool.id}
            title={tool.label}
            onClick={() => onToolSelect(tool.id)}
            className="w-[34px] h-[34px] flex items-center justify-center cursor-pointer transition-colors"
            style={{ backgroundColor: active ? theme.accent : 'transparent', color: active ? '#ffffff' : theme.muted }}
          >
            <Icon size={17} strokeWidth={1.75} style={{ color: active ? '#ffffff' : theme.muted }} />
          </button>
        );
      })}

      <div className="w-6 border-b my-1" style={{ borderColor: theme.border }} />

      <button
        title="Magnet Mode (Snap to OHLC)"
        onClick={onMagnetToggle}
        className="w-[34px] h-[34px] flex items-center justify-center cursor-pointer"
        style={{ backgroundColor: magnetMode ? '#151b28' : 'transparent', color: magnetMode ? theme.accent : theme.muted, border: magnetMode ? `1px solid ${theme.accent}` : '1px solid transparent' }}
      >
        <Magnet size={17} style={{ color: magnetMode ? theme.accent : theme.muted }} />
      </button>

      <button title="Clear All Drawings" onClick={onClearDrawings} className="w-[34px] h-[34px] flex items-center justify-center cursor-pointer hover:opacity-80 mt-auto" style={{ color: theme.bear }}>
        <Trash2 size={17} style={{ color: theme.bear }} />
      </button>
    </aside>
  );
}
