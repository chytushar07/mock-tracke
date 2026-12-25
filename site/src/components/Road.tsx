import * as React from 'react';
import { motion } from 'motion/react';
import { CountingNumber } from '@animate-ui/react/primitives/texts/counting-number';
import { Check, Target } from 'lucide-react';
import { Spotlight } from '@/components/motion-primitives/spotlight';
import { Card, Badge, Button, Tip } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { useCore, useDerived } from '@/core/react';
import { roadView } from '@/core/road.js';
import { redoView, mmss } from '@/core/derive';
import { cn } from '@/lib/utils';

const SHORT: Record<string, string> = { 'Data Insights': 'Data Insights', Quant: 'Quant', Verbal: 'Verbal' };
const tone = (acc: number | null) => (acc == null ? 'bg-muted-foreground/40' : acc >= 0.7 ? 'bg-good' : acc >= 0.5 ? 'bg-warn' : 'bg-wrong');

/** Road to 705 (Siddhi): section targets that add up, hard-question accuracy, and today's question mix toward the gap. */
export function RoadCard() {
  const [core, state] = useCore();
  const target = useDerived(() => core.target()); // the target she sets under Practice test scores
  const v = useDerived((H) => roadView(H, { target }), [target]);
  const redo = useDerived((H) => redoView(H, core), [state.imgV]);
  const official = v.basis === 'official'; const fromExam = v.basis !== 'balance';
  const toScores = () => { document.getElementById('scoreband')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); setTimeout(() => { const b = document.getElementById('sc-add'); if (b && b.getAttribute('data-state') !== 'open') b.click(); }, 450); };
  const toRedo = () => document.getElementById('redoband')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const allDone = v.sections.every((s) => s.doneToday >= s.goal);
  return (
    <Card id="roadband" className="overflow-hidden">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-brand-soft/70 to-transparent" />
      <div className="relative flex flex-wrap items-start gap-3 px-5 pt-5">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight"><Icon icon={Target} size={17} animate className="text-brand" />Road to {v.target}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {v.need >= 270 ? `A perfect 90 in each section adds up to ${v.target}.` : `Sections of about ${v.sections[0].target} each add up to ${v.target} (${v.need} in all).`}{' '}
            {fromExam ? `Today's mix aims at your biggest gap from your ${official ? 'official exam' : (v.lastSections.provider || 'mock')} of ${v.lastSections.date} (${v.lastSections.total}).` : "No official practice exam yet, so today's mix evens out your practice. Add one to aim it at your real gaps."}
          </p>
        </div>
        <Badge tone="brand" id="road-focus">Focus: {v.focus}</Badge>
      </div>
      <div className="relative grid gap-3 p-5 pt-4 md:grid-cols-3">
        {v.sections.map((s, i) => {
          const pct = Math.min(1, s.goal ? s.doneToday / s.goal : 1);
          const done = s.doneToday >= s.goal;
          return (
            <motion.div key={s.name} data-section={s.name} initial={{ opacity: 0, y: 10, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ type: 'spring', stiffness: 200, damping: 26, delay: 0.05 + i * 0.06 }}
              className={cn('road-sec group relative overflow-hidden rounded-xl border bg-background/60 p-4', s.name === v.focus && 'border-brand/40 ring-1 ring-brand/20')}>
              <Spotlight className="from-brand/15 via-brand/5 to-transparent blur-xl" size={220} />
              <div className="relative flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold">{SHORT[s.name]}</h3>
                <span className="text-xs text-muted-foreground tabular-nums">{s.current != null ? <>{official ? 'official' : 'mock'} <b className="text-foreground">{s.current}</b> → </> : null}target <b className="text-foreground">{s.target}</b></span>
              </div>
              <div className="relative mt-3 flex items-end justify-between">
                <div className="text-2xl font-semibold tracking-tight tabular-nums"><span className="road-done"><CountingNumber number={s.doneToday} fromNumber={0} transition={{ stiffness: 90, damping: 50 }} /></span><span className="text-base text-muted-foreground"> / {s.goal}</span></div>
                <span className="mb-1 text-xs text-muted-foreground">{done ? <span className="inline-flex items-center gap-1 font-medium text-good"><Check className="size-3.5" />done today</span> : `${s.goal - s.doneToday} to go today`}</span>
              </div>
              <div className="relative mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                <motion.i initial={{ width: 0 }} animate={{ width: `${pct * 100}%` }} transition={{ type: 'spring', stiffness: 90, damping: 50 }} className={cn('block h-full rounded-full', done ? 'bg-good' : 'bg-brand')} />
              </div>
              <dl className="relative mt-3 space-y-1.5 text-xs">
                <Tip content={`GMAT Club questions marked ${v.hardMin} or harder, last 30 days. A ${v.target} needs ${v.target >= 755 ? 'nearly all' : 'most'} of these right.`}>
                  <div className="flex cursor-help items-center gap-2"><dt className="text-muted-foreground">Hard questions ({v.hardMin}+)</dt><dd className="ml-auto font-medium tabular-nums">{s.hard.acc == null ? '–' : `${Math.round(s.hard.acc * 100)}% right`}<span className="font-normal text-muted-foreground">{s.hard.judged ? ` of ${s.hard.judged}` : ''}</span></dd><i className={cn('size-2 rounded-full', tone(s.hard.acc))} /></div>
                </Tip>
                <div className="flex items-center gap-2"><dt className="text-muted-foreground">Share of practice, 14 days</dt><dd className={cn('ml-auto font-medium tabular-nums', s.share14 < 0.25 && 'text-brand')}>{Math.round(s.share14 * 100)}%</dd></div>
                <div className="flex items-center gap-2"><dt className="text-muted-foreground">Average time</dt><dd className={cn('ml-auto font-medium tabular-nums', s.avgS != null && s.avgS > s.paceS && 'text-wrong')}>{s.avgS == null ? '–' : mmss(s.avgS * 1000)}<span className="font-normal text-muted-foreground"> / pace {mmss(s.paceS * 1000)}</span></dd></div>
              </dl>
            </motion.div>
          );
        })}
      </div>
      <div className="relative flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-5 py-3 text-sm">
        <span id="road-today" className={cn('font-medium', allDone && 'text-good')}>{allDone ? `Today's mix is done (${v.doneToday} questions). Brilliant!` : `Today: ${v.doneToday} question${v.doneToday === 1 ? '' : 's'} · still to go: ${v.sections.filter((s) => s.doneToday < s.goal).map((s) => `${s.name} ${s.goal - s.doneToday}`).join(', ')}`}</span>
        {v.sc14 > 0 && <span className="text-xs text-muted-foreground">{v.sc14} Sentence Correction question{v.sc14 === 1 ? '' : 's'} in the last two weeks not counted: no longer on the GMAT.</span>}
        <span className="ml-auto flex flex-wrap gap-2">
          {redo.due.length > 0 && <Button id="road-redo" size="sm" onClick={toRedo}>Redo {Math.min(redo.due.length, redo.perDay)} mistake{redo.due.length === 1 ? '' : 's'} today</Button>}
          {(!official || (v.daysSinceOfficial ?? 0) >= 21) && <Button id="road-mock" size="sm" variant="primary" onClick={toScores}>{official ? 'Time for another official exam' : 'Add an official exam'}</Button>}
        </span>
      </div>
    </Card>
  );
}
