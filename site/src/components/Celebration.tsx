// "100+ more questions" celebration: the cat on a glowing card, the count rolling up, confetti, and a message that
// grows with the gain. Shown once per 100 new questions (remembered per person in this browser); ?celebrate previews it.
import * as React from 'react';
import { CountingNumber } from '@animate-ui/react/primitives/texts/counting-number';
import { GlowEffect } from '@/components/motion-primitives/glow-effect';
import { TextEffect } from '@/components/motion-primitives/text-effect';
import { Dialog, Button } from '@/components/ui';
import { Cat } from './Cat';
import { useReducedMotion } from '@/core/react';

const KEY = (p: string) => `mt:celebrated:${p || 'anon'}`;
const read = (k: string) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage off */ } };

export type Cheer = { gain: number; total: number; current: number; best: number; since: string | null };

/** Waits for the numbers to settle (Drive loads arrive in steps), then decides once. */
export function useCelebration(person: string, streak: { total: number; beforeToday: number; current: number; best: number; days: number }, ready: boolean) {
  const [cheer, setCheer] = React.useState<Cheer | null>(null);
  React.useEffect(() => {
    if (!ready || !streak.days) return;
    const force = /[?&#]celebrate\b/.test(location.href);
    const t = setTimeout(() => {
      const k = KEY(person); let base = read(k);
      if (base == null) { base = { count: streak.beforeToday, at: null }; write(k, base); }
      const gain = streak.total - base.count;
      if (force || gain >= 100) { write(k, { count: streak.total, at: new Date().toISOString() }); setCheer({ gain: Math.max(gain, 0), total: streak.total, current: streak.current, best: streak.best, since: base.at }); }
      else if (streak.total < base.count) write(k, { ...base, count: Math.max(streak.total, 0) });
    }, force ? 200 : 2500);
    return () => clearTimeout(t);
  }, [person, streak.total, streak.days, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  return [cheer, () => setCheer(null)] as const;
}

function message(name: string, c: Cheer) {
  const first = name.split(' ')[0];
  const head = c.gain >= 300 ? `Outstanding, ${first}!` : c.gain >= 200 ? `Superb work, ${first}!` : `Brilliant, ${first}!`;
  const body = `${c.gain.toLocaleString()} more questions since you last looked. That is serious, steady practice.` + (c.current >= 3 ? ` ${c.current} days in a row, too: consistency like this is what moves a score.` : ' Every question you work through makes the next one easier.');
  const tail = c.current >= c.best && c.current >= 3 ? 'Your best streak yet. Keep it alive tomorrow!' : 'Keep going: the next hundred is already on its way.';
  return { head, body, tail };
}

export function Celebration({ name, cheer, onClose }: { name: string; cheer: Cheer | null; onClose: () => void }) {
  const calm = useReducedMotion();
  const canvas = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => { if (!cheer || calm) return; let stop = () => {}; const t = setTimeout(() => { if (canvas.current) stop = confetti(canvas.current); }, 120); return () => { clearTimeout(t); stop(); }; }, [cheer, calm]);
  if (!cheer) return null;
  const m = message(name, cheer);
  return (
    <>
      <canvas ref={canvas} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[60]" />
      <Dialog open onOpenChange={(o) => !o && onClose()} title={m.head} hideTitle className="max-w-[420px] overflow-visible p-0">
        <div id="cheer" className="relative" data-gain={cheer.gain}>
          <div className="pointer-events-none absolute -inset-3 -z-10 opacity-70"><GlowEffect colors={['#ff9db4', '#ffd166', '#c4b5fd', '#7dd3fc']} mode="rotate" blur="strong" duration={8} /></div>
          <div className="relative overflow-hidden rounded-2xl bg-popover px-6 pt-4 pb-6 text-center">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-brand-soft to-transparent" />
            <Cat className="relative mx-auto -mt-1 h-36 w-40" />
            <div className="relative mt-1 flex items-baseline justify-center gap-1.5">
              <span className="bg-gradient-to-br from-brand to-[#f59e0b] bg-clip-text text-5xl font-bold tracking-tight text-transparent tabular-nums">
                +<CountingNumber number={cheer.gain} fromNumber={0} transition={{ stiffness: 90, damping: 50 }} className="cheer-gain" />
              </span>
              <span className="text-sm text-muted-foreground">questions</span>
            </div>
            <TextEffect per="word" preset="fade-in-blur" as="h2" className="relative mt-3 text-2xl font-semibold tracking-tight" delay={0.15}>{m.head}</TextEffect>
            <p className="relative mt-2 text-sm text-muted-foreground">{m.body}</p>
            <div className="relative mt-5 grid grid-cols-3 gap-2">
              {[[cheer.total.toLocaleString(), 'questions in total'], [cheer.current, 'day streak'], [cheer.best, 'best streak']].map(([v, l]) => (
                <div key={String(l)} className="rounded-xl border bg-muted/40 px-2 py-2.5"><div className="text-xl font-semibold tabular-nums">{v}</div><div className="text-[11px] text-muted-foreground">{l}</div></div>
              ))}
            </div>
            <p className="relative mt-4 text-sm font-medium">{m.tail}</p>
            {cheer.since && <p className="relative mt-1 text-xs text-muted-foreground">Since {new Date(cheer.since).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</p>}
            <Button variant="brand" size="lg" className="relative mt-5 w-full" onClick={onClose} autoFocus>Keep going</Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}

/** Two bursts from the lower corners, then a light rain: ribbons, squares and dots in the card's colours. */
function confetti(cv: HTMLCanvasElement) {
  const ctx = cv.getContext('2d')!; const dpr = Math.min(2, devicePixelRatio || 1);
  const size = () => { cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
  size(); addEventListener('resize', size);
  const COLORS = ['#f472b6', '#db2777', '#ffd166', '#ffffff', '#7dd3fc', '#c4b5fd', '#fb7185'];
  type P = { x: number; y: number; vx: number; vy: number; r: number; rot: number; vr: number; c: string; k: number; w: number; life: number };
  const parts: P[] = [];
  const add = (x: number, y: number, n: number, ang: number, spread: number, sp: number) => { for (let i = 0; i < n; i++) { const a = ang + (Math.random() - 0.5) * spread, v = sp * (0.55 + Math.random() * 0.6); parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 4 + Math.random() * 6, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3, c: COLORS[i % COLORS.length], k: Math.random(), w: Math.random() * 6.28, life: 0 }); } };
  add(0, innerHeight, 110, -Math.PI / 3, 0.9, 17); add(innerWidth, innerHeight, 110, (-Math.PI * 2) / 3, 0.9, 17);
  let raf = 0, alive = true, tick = 0; const t0 = performance.now();
  const frame = (t: number) => {
    if (!alive) return;
    if (t - t0 < 2400 && tick++ % 3 === 0) add(Math.random() * innerWidth, -10, 2, Math.PI / 2, 0.6, 2.5);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i]; p.life++; p.vy += 0.32; p.vx *= 0.985; p.vy *= 0.985; p.w += 0.12; p.x += p.vx + Math.sin(p.w) * 0.6; p.y += p.vy; p.rot += p.vr;
      if (p.y > innerHeight + 40 || p.life > 400) { parts.splice(i, 1); continue; }
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c; ctx.globalAlpha = Math.min(1, (400 - p.life) / 60);
      if (p.k < 0.25) { ctx.beginPath(); ctx.arc(0, 0, p.r / 2, 0, 6.28); ctx.fill(); }
      else if (p.k < 0.6) { ctx.scale(1, Math.cos(p.w)); ctx.fillRect(-p.r, -p.r / 5, p.r * 2, p.r / 2.5); }
      else { ctx.scale(Math.cos(p.w), 1); ctx.fillRect(-p.r / 2, -p.r / 3, p.r, p.r / 1.5); }
      ctx.restore();
    }
    if (parts.length || t - t0 < 2400) raf = requestAnimationFrame(frame); else ctx.clearRect(0, 0, innerWidth, innerHeight);
  };
  raf = requestAnimationFrame(frame);
  return () => { alive = false; cancelAnimationFrame(raf); removeEventListener('resize', size); ctx.clearRect(0, 0, innerWidth, innerHeight); };
}
