import * as React from 'react';
import { motion } from 'motion/react';

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = React.useRef<T>(null); const [w, setW] = React.useState(0);
  React.useLayoutEffect(() => { const el = ref.current; if (!el) return; const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); setW(el.clientWidth); return () => ro.disconnect(); }, []);
  return [ref, w];
}
const draw = { initial: { pathLength: 0, opacity: 0 }, animate: { pathLength: 1, opacity: 1 }, transition: { duration: 0.9, ease: [0.215, 0.61, 0.355, 1] } } as const;
const dot = (i: number) => ({ initial: { scale: 0 }, animate: { scale: 1 }, transition: { type: 'spring' as const, stiffness: 500, damping: 24, delay: 0.4 + i * 0.05 } });

type Score = { id: string; date: string; total: number; kind: string; provider?: string };
export function ScoreChart({ live, target, height = 220 }: { live: Score[]; target: number; height?: number }) {
  const [ref, W] = useWidth<HTMLDivElement>(); const H = height;
  let body: React.ReactNode = null;
  if (W && live.length) {
    const ts = live.map((x) => Date.parse(x.date)); const t0 = Math.min(...ts), t1 = Math.max(...ts);
    const vals = [...live.map((x) => x.total), target]; const lo = Math.max(205, Math.floor((Math.min(...vals) - 40) / 50) * 50), hi = Math.min(805, Math.ceil((Math.max(...vals) + 40) / 50) * 50);
    const x = (d: string) => (t1 === t0 ? W / 2 : 44 + ((Date.parse(d) - t0) / (t1 - t0)) * (W - 64)), y = (v: number) => 12 + (1 - (v - lo) / (hi - lo)) * (H - 36);
    const off = live.filter((z) => z.kind === 'official');
    const grid = []; for (let v = lo; v <= hi; v += 50) grid.push(v);
    const dates = [...new Set(live.map((z) => z.date))]; const step = Math.ceil(dates.length / Math.max(2, Math.floor(W / 90)));
    body = (
      <svg id="sc-chart" width={W} height={H} role="img" aria-label="Practice test scores over time" className="overflow-visible">
        {grid.map((v) => <g key={v}><line x1={40} x2={W - 12} y1={y(v)} y2={y(v)} className="stroke-border" /><text x={34} y={y(v) + 4} textAnchor="end" className="fill-muted-foreground text-[11px]">{v}</text></g>)}
        <line x1={40} x2={W - 12} y1={y(target)} y2={y(target)} className="stroke-brand" strokeWidth={1.5} strokeDasharray="5 4" />
        <text x={W - 14} y={y(target) - 6} textAnchor="end" className="fill-brand text-[11px] font-medium">target {target}</text>
        {off.length > 1 && <motion.polyline {...draw} fill="none" className="stroke-foreground" strokeWidth={2.25} strokeLinejoin="round" points={off.map((z) => `${x(z.date)},${y(z.total)}`).join(' ')} />}
        {live.map((z, i) => <motion.circle key={z.id} {...dot(i)} cx={x(z.date)} cy={y(z.total)} r={4.5} className={z.kind === 'official' ? 'fill-foreground' : 'fill-card stroke-muted-foreground'} strokeWidth={2}><title>{`${z.date}: ${z.total} ${z.kind === 'official' ? 'official' : z.provider || 'other provider'}`}</title></motion.circle>)}
        {dates.filter((_, i) => i % step === 0).map((d) => <text key={d} x={x(d)} y={H - 4} textAnchor="middle" className="fill-muted-foreground text-[11px]">{d.slice(5)}</text>)}
      </svg>
    );
  }
  return <div ref={ref} style={{ height }} className="w-full">{body}</div>;
}

type Pt = { week: string; accuracy: number; n: number };
export function TrendChart({ series, weeks, height = 200 }: { series: Record<string, Pt[]>; weeks: string[]; height?: number }) {
  const [ref, W] = useWidth<HTMLDivElement>(); const H = height;
  const COLORS: Record<string, string> = { GMAT: 'var(--brand)', CAT: 'var(--foreground)', OTHER: 'var(--muted-foreground)' };
  let body: React.ReactNode = <p className="pt-10 text-center text-sm text-muted-foreground">This appears once you have practised in two different weeks.</p>;
  if (W && weeks.length >= 2) {
    const x = (w: string) => 36 + (weeks.indexOf(w) / (weeks.length - 1)) * (W - 52), y = (a: number) => 10 + (1 - a) * (H - 34);
    const step = Math.ceil(weeks.length / Math.max(2, Math.floor(W / 80)));
    body = (
      <svg id="trend" width={W} height={H} role="img" aria-label="Share right, week by week" className="overflow-visible">
        {[0, 0.25, 0.5, 0.75, 1].map((a) => <g key={a}><line x1={36} x2={W - 12} y1={y(a)} y2={y(a)} className="stroke-border" /><text x={30} y={y(a) + 4} textAnchor="end" className="fill-muted-foreground text-[11px]">{a * 100}%</text></g>)}
        {Object.entries(series).map(([ex, pts]) => (
          <g key={ex}>
            <motion.polyline {...draw} fill="none" stroke={COLORS[ex] || 'var(--muted-foreground)'} strokeWidth={2.25} strokeLinejoin="round" points={pts.map((p) => `${x(p.week)},${y(p.accuracy)}`).join(' ')} />
            {pts.map((p, i) => <motion.circle key={p.week} {...dot(i)} cx={x(p.week)} cy={y(p.accuracy)} r={3.5} fill={COLORS[ex] || 'var(--muted-foreground)'}><title>{`${ex} ${p.week}: ${Math.round(p.accuracy * 100)}% of ${p.n}`}</title></motion.circle>)}
          </g>
        ))}
        {weeks.filter((_, i) => i % step === 0).map((w) => <text key={w} x={x(w)} y={H - 4} textAnchor="middle" className="fill-muted-foreground text-[11px]">{w.slice(5)}</text>)}
      </svg>
    );
  }
  return <div ref={ref} style={{ height }} className="w-full">{body}</div>;
}
