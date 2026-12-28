//! src/components/EquityCurve.tsx - Equity curve canvas renderer
import { useEffect, useRef } from 'react';

interface EquityCurveProps {
  equityCurve: Array<{ time_ms: number; equity: number; balance: number; drawdown_pct: number }>;
  theme: { text: string; muted: string; bull: string; bear: string; panelAlt: string };
  width: number;
  height: number;
}

export default function EquityCurve({
  equityCurve,
  theme,
  width,
  height,
}: EquityCurveProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || equityCurve.length === 0) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const equities = equityCurve.map(p => p.equity);
    const drawdowns = equityCurve.map(p => p.drawdown_pct);

    const maxEq = Math.max(...equities);
    const minEq = Math.min(...equities);
    const maxDD = Math.max(...drawdowns, 0);

    const rangeEq = maxEq - minEq || 1;
    const rangeDD = maxDD || 1;

    const padding = 30;
    const plotW = width - padding * 2;
    const plotH = height - padding * 2;

    ctx.beginPath();
    ctx.strokeStyle = theme.bull;
    ctx.lineWidth = 2;
    equities.forEach((eq, i) => {
      const x = padding + (i / (equities.length - 1)) * plotW;
      const y = height - padding - ((eq - minEq) / rangeEq) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    ctx.beginPath();
    ctx.fillStyle = theme.bear;
    ctx.globalAlpha = 0.2;
    equities.forEach((_, i) => {
      const x = padding + (i / (equities.length - 1)) * plotW;
      const dd = drawdowns[i];
      const yTop = height - padding - (dd / rangeDD) * plotH * 0.5;
      const yBottom = height - padding;
      if (i === 0) ctx.moveTo(x, yBottom);
      ctx.lineTo(x, yTop);
    });
    ctx.lineTo(width - padding, height - padding);
    ctx.lineTo(padding, height - padding);
    ctx.fill();
    ctx.globalAlpha = 1.0;

    ctx.fillStyle = theme.muted;
    ctx.font = '10px sans-serif';
    ctx.fillText('$' + maxEq.toFixed(0), padding, padding + 10);
    ctx.fillText('$' + minEq.toFixed(0), padding, height - padding - 5);
    ctx.fillText('DD: ' + maxDD.toFixed(1) + '%', width - padding - 60, padding + 10);
  }, [equityCurve, theme, width, height]);

  return (
    <canvas ref={canvasRef} width={width} height={height} style={{ width, height, display: 'block' }} />
  );
}
