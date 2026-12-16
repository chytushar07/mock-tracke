import { motion } from 'motion/react';
import { Flame } from 'lucide-react';
import { Icon } from '@/components/Icon';
import { SlidingNumber } from '@animate-ui/react/primitives/texts/sliding-number';
import { BorderTrail } from '@/components/motion-primitives/border-trail';
import { Spotlight } from '@/components/motion-primitives/spotlight';
import { Card, Tip } from '@/components/ui';
import { cn } from '@/lib/utils';

type Streak = { current: number; best: number; doneToday: boolean; atRisk: boolean; last14: { day: string; n: number }[]; today: number; days: number };

export function StreakCard({ s, className }: { s: Streak; className?: string }) {
  const lit = s.current > 0;
  const max = Math.max(1, ...s.last14.map((d) => d.n));
  const note = s.doneToday ? `${s.today} question${s.today === 1 ? '' : 's'} today` : s.atRisk ? 'Practise today to keep it going' : 'Start a new streak today';
  return (
    <Card id="streak" className={cn("overflow-hidden p-5", className)} data-lit={lit || undefined} data-current={s.current} data-best={s.best}>
      <Spotlight className="from-brand/25 via-brand/10 to-transparent blur-xl" size={220} />
      {lit && <BorderTrail className="bg-gradient-to-l from-[#ffd166] via-brand to-transparent" size={70} transition={{ repeat: Infinity, duration: 6, ease: 'linear' }} />}
      <div className="relative flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Streak</p>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="streak-n text-4xl font-semibold tracking-tight tabular-nums"><SlidingNumber number={s.current} /></span>
            <span className="text-sm text-muted-foreground">day{s.current === 1 ? '' : 's'} in a row</span>
          </div>
        </div>
        <span className={cn('grid size-10 place-items-center rounded-xl', lit ? 'bg-[#ffd166]/20 text-[#f59e0b]' : 'bg-muted text-muted-foreground')}>
          <Icon icon={Flame} size={22} animate={lit} loop={lit} />
        </span>
      </div>
      <div className="relative mt-5 flex h-12 items-end gap-[5px]" role="img" aria-label="Questions per day, last 14 days">
        {s.last14.map((d, i) => (
          <Tip key={d.day} content={`${new Date(d.day + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}: ${d.n} question${d.n === 1 ? '' : 's'}`}>
            <motion.i
              initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ type: 'spring', stiffness: 200, damping: 20, delay: 0.15 + i * 0.03 }}
              style={{ height: `${d.n ? Math.max(16, (d.n / max) * 100) : 8}%`, originY: 1 }}
              className={cn('block flex-1 rounded-[4px]', d.n ? 'bg-foreground/85' : 'bg-muted', i === 13 && 'outline-2 outline-offset-2 outline-brand/60', i === 13 && d.n && 'bg-brand')} />
          </Tip>
        ))}
      </div>
      <div className="relative mt-3 flex items-center justify-between text-xs">
        <span className={cn('streak-note', s.atRisk ? 'font-medium text-brand' : 'text-muted-foreground')}>{note}</span>
        <span className="streak-best text-muted-foreground">best {s.best}</span>
      </div>
    </Card>
  );
}
