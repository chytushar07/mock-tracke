import * as React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ExternalLink, Check, RotateCcw } from 'lucide-react';
import { Card, CardHeader, Badge, Progress, Tip } from '@/components/ui';
import { useCore, useDerived } from '@/core/react';
import { redoView, REDO_DAYS } from '@/core/derive';
import { cn } from '@/lib/utils';

const SEC_DOT: Record<string, string> = { Quant: 'bg-[oklch(0.62_0.17_250)]', Verbal: 'bg-[oklch(0.65_0.17_150)]', 'Data Insights': 'bg-[oklch(0.7_0.15_70)]' };
const fmtDay = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); };
const fmtAt = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const searchUrl = (title: string) => `https://www.google.com/search?q=${encodeURIComponent('site:gmatclub.com ' + title.replace(/…$/, ''))}`;

/** One question to redo: where it's from, when it went wrong, how far along it is, and a link to do it again. */
function Item({ x, i }: { x: any; i: number }) {
  const s = x.redo; const href = x.url || searchUrl(x.title);
  return (
    <motion.li layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 28, delay: Math.min(i, 8) * 0.03 }}
      className="flex items-start gap-3 py-3" data-redo={x.qid}>
      <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', SEC_DOT[x.section] || 'bg-muted-foreground')} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs text-muted-foreground">{[x.section, x.topic, x.subtopic].filter(Boolean).join(' · ') || 'Question'}</p>
        <p className="mt-0.5 line-clamp-2 text-sm font-medium">{x.title || 'Untitled question'}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span>Wrong on {fmtAt(s.wrongAt)}{s.wrongs > 1 ? ` (${s.wrongs} times)` : ''}</span>
          <Tip content={`Right redos so far: ${s.step} of ${REDO_DAYS.length}. Each one brings it back later (${REDO_DAYS.join(', ')} days); a wrong one starts it again.`}>
            <span className="inline-flex cursor-help items-center gap-0.5" aria-label={`${s.step} of ${REDO_DAYS.length} right redos`}>
              {REDO_DAYS.map((_, k) => <span key={k} className={cn('h-1.5 w-3 rounded-full', k < s.step ? 'bg-good' : 'bg-muted')} />)}
            </span>
          </Tip>
          {s.dueDay && <span>{s.stage === 'queued' && s.dueDay > todayKey() ? `back on ${fmtDay(s.dueDay)}` : ''}</span>}
        </div>
      </div>
      <a href={href} target="_blank" rel="noopener" className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border bg-card px-2.5 text-xs font-medium shadow-xs transition-colors hover:bg-accent">
        {x.url ? 'Redo' : 'Find it'}<ExternalLink className="size-3.5" />
      </a>
    </motion.li>
  );
}
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Today's mistakes to redo (SPEC §13). Redoing one with the extension on ticks it off by itself. */
export function RedoCard() {
  const [core, state] = useCore();
  const v = useDerived((H) => redoView(H, core), [state.imgV]);
  const [all, setAll] = React.useState(false);
  const inQueue = v.due.length + v.upcoming.length;
  if (!inQueue && !v.learnt.length) return null;
  const goal = Math.min(v.perDay, v.doneToday + v.due.length);
  const done = v.doneToday >= goal;
  const tomorrow = v.upcoming.filter((x: any) => x.redo.dueDay === nextDay()).length;
  const list = all ? v.due.slice(0, 60) : v.today;
  return (
    <Card id="redoband">
      <CardHeader title="Redo your mistakes"
        sub={`Every question you got wrong comes back after ${REDO_DAYS.slice(0, -1).join(', ')} and ${REDO_DAYS.at(-1)} days until you get it right each time. Redo it on its page with the extension on and it is ticked off by itself.`}
        action={<div className="flex flex-wrap gap-1.5">
          <Badge tone={v.due.length ? 'brand' : 'muted'} id="redo-due">{v.due.length} due</Badge>
          <Badge tone="muted">{inQueue} in the queue</Badge>
          {v.learnt.length > 0 && <Badge tone="right">{v.learnt.length} learnt</Badge>}
        </div>} />
      <div className="px-5 pt-4">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span id="redo-today" className="font-medium">{done ? (v.doneToday ? `Today's redos are done: ${v.doneToday}` : 'Nothing to redo today') : `Today: ${v.doneToday} of ${goal} redone`}</span>
          {!done && tomorrow > 0 && <span className="text-xs text-muted-foreground">{tomorrow} more tomorrow</span>}
          {done && v.upcoming.length > 0 && <span className="text-xs text-muted-foreground">Next ones on {fmtDay(v.upcoming[0].redo.dueDay)}</span>}
        </div>
        <Progress value={goal ? (100 * Math.min(v.doneToday, goal)) / goal : 100} className="mt-2" />
      </div>
      {done && !all ? (
        <div className="flex items-center gap-2 px-5 py-4 text-sm text-muted-foreground"><Check className="size-4 text-good" />{v.due.length ? `${v.due.length} more are waiting if you want to keep going.` : 'Come back tomorrow for the next ones.'}</div>
      ) : (
        <ul id="redo-list" className="divide-y px-5">
          <AnimatePresence initial={false}>{list.map((x: any, i: number) => <Item key={x.key} x={x} i={i} />)}</AnimatePresence>
        </ul>
      )}
      {v.due.length > v.today.length && (
        <div className="border-t px-5 py-3">
          <button type="button" id="redo-more" onClick={() => setAll(!all)} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand underline-offset-4 hover:underline">
            <RotateCcw className="size-3.5" />{all ? 'Show only today\'s set' : `Show all ${v.due.length} due`}
          </button>
        </div>
      )}
      <div className="h-1" />
    </Card>
  );
}
const nextDay = () => { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
