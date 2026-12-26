import { Play, Pause, Undo2, Redo2, Camera, Sun, Moon, Clock, Layers } from 'lucide-react';

interface ToolbarProps {
  themeMode: 'dark' | 'light';
  onThemeToggle: () => void;
  isPlaying: boolean;
  onPlayPause: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSnapshot: () => void;
  onSidebarToggle: () => void;
  londonClock: string;
  undoCount: number;
  redoCount: number;
}

export default function Toolbar({ themeMode, onThemeToggle, isPlaying, onPlayPause, onUndo, onRedo, onSnapshot, onSidebarToggle, londonClock, undoCount, redoCount }: ToolbarProps) {
  return (
    <header className="h-[44px] w-full flex items-center justify-between px-2 border-b shrink-0 z-30" style={{ backgroundColor: '#11151f', borderColor: '#1f2633' }}>
      <div className="flex items-center h-full gap-1 overflow-x-auto">
        <div className="flex items-center gap-2 pr-3 pl-1 h-full border-r shrink-0" style={{ borderColor: '#1f2633' }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <rect x="2" y="2" width="20" height="20" stroke="#2962ff" strokeWidth="2" />
            <rect x="6" y="10" width="3" height="8" fill="#089981" />
            <rect x="11" y="6" width="3" height="12" fill="#e2e8f0" />
            <rect x="16" y="8" width="3" height="6" fill="#f23645" />
          </svg>
          <span className="font-bold tracking-wider text-sm whitespace-nowrap" style={{ color: '#e2e8f0' }}>DTB CHART</span>
        </div>
        <div className="relative h-full flex items-center border-r pr-1" style={{ borderColor: '#1f2633' }}>
          <button className="flex items-center gap-2 px-2.5 h-[30px] text-xs font-semibold hover:opacity-80 cursor-pointer" style={{ color: '#e2e8f0' }}>
            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" style={{ color: '#78849a' }}><circle cx="11" cy="11" r="8" /><path d="m21 21l-4.35-4.35" /></svg>
            <span className="font-semibold" style={{ color: '#e2e8f0' }}>EUR/USD</span>
            <span className="text-[10px] font-medium px-1 py-0.5 border" style={{ borderColor: '#1f2633', color: '#78849a' }}>FX</span>
            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" style={{ color: '#78849a' }}><polyline points="6 9 12 15 18 9" /></svg>
          </button>
        </div>
        <div className="flex items-center h-full px-1 border-r gap-0.5 shrink-0" style={{ borderColor: '#1f2633' }}>
          {['1m', '5m', '15m', '1H', '4H', '1D', '1W'].map(tf => (
            <button key={tf} className="px-2 h-[28px] text-[11px] font-semibold cursor-pointer" style={{ backgroundColor: tf === '15m' ? '#2962ff' : 'transparent', color: tf === '15m' ? '#ffffff' : '#78849a' }}>
              {tf}
            </button>
          ))}
        </div>
        <div className="flex items-center h-full px-1 border-r gap-0.5 shrink-0" style={{ borderColor: '#1f2633' }}>
          {['Candles', 'Hollow', 'Line', 'Area'].map(cs => (
            <button key={cs} className="px-2 h-[28px] text-[11px] font-medium cursor-pointer" style={{ backgroundColor: cs === 'Candles' ? '#151b28' : 'transparent', color: cs === 'Candles' ? '#e2e8f0' : '#78849a', border: cs === 'Candles' ? '1px solid #1f2633' : '1px solid transparent' }}>
              {cs.split(' ')[0]}
            </button>
          ))}
        </div>
        <div className="relative h-full flex items-center border-r px-1" style={{ borderColor: '#1f2633' }}>
          <button className="flex items-center gap-1.5 px-2.5 h-[28px] text-xs font-medium cursor-pointer" style={{ color: '#e2e8f0' }}>
            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" style={{ color: '#2962ff' }}><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
            <span>Indicators</span>
          </button>
        </div>
      </div>

      <div className="flex items-center h-full gap-1 shrink-0">
        <button onClick={onPlayPause} title={isPlaying ? 'Pause live tick feed' : 'Resume live tick feed'} className="flex items-center gap-1.5 px-2 h-[28px] text-[11px] font-semibold border cursor-pointer" style={{ borderColor: '#1f2633', color: isPlaying ? '#089981' : '#78849a', backgroundColor: '#151b28' }}>
          {isPlaying ? <Pause size={12} /> : <Play size={12} />}
          <span className="hidden sm:inline">{isPlaying ? 'LIVE' : 'PAUSED'}</span>
        </button>
        <button onClick={onUndo} title="Undo drawing" className="p-1.5 cursor-pointer hover:opacity-80" style={{ color: undoCount ? '#e2e8f0' : '#78849a' }}><Undo2 size={14} /></button>
        <button onClick={onRedo} title="Redo drawing" className="p-1.5 cursor-pointer hover:opacity-80" style={{ color: redoCount ? '#e2e8f0' : '#78849a' }}><Redo2 size={14} /></button>
        <button onClick={onSnapshot} title="Snapshot" className="p-1.5 cursor-pointer hover:opacity-80" style={{ color: '#78849a' }}><Camera size={14} /></button>
        <div className="hidden md:flex items-center gap-1.5 px-2.5 h-[28px] border-l border-r text-[11px] font-semibold" style={{ borderColor: '#1f2633', color: '#e2e8f0' }}>
          <Clock size={12} style={{ color: '#78849a' }} />
          <span>{londonClock} UTC</span>
        </div>
        <button onClick={onThemeToggle} title="Toggle Dark / Light theme" className="p-1.5 cursor-pointer hover:opacity-80" style={{ color: '#e2e8f0' }}>
          {themeMode === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        <button onClick={onSidebarToggle} title="Toggle Right Panel" className="p-1.5 cursor-pointer hover:opacity-80" style={{ color: '#2962ff' }}><Layers size={15} /></button>
      </div>
    </header>
  );
}
