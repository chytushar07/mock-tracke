import * as React from 'react';
import { EmptyState } from '@/components/EmptyState';
import { AnimatePresence, motion } from 'motion/react';
import { AnimatedGroup } from '@/components/motion-primitives/animated-group';
import { Spotlight } from '@/components/motion-primitives/spotlight';
import { Card, Badge, Button, Select, Dialog } from '@/components/ui';
import { useCore, useDerived, useMedia, type Screen } from '@/core/react';
import { sessionView, questionFacts, mmss, ansText, alsoTags, PATTERN } from '@/core/derive';
import { cn } from '@/lib/utils';

const RES = { right: 'Right', wrong: 'Wrong', pending: 'No key yet', skip: 'Unanswered' } as Record<string, string>;
const EDGE = { right: 'bg-good', wrong: 'bg-wrong', pending: 'bg-muted-foreground/40', skip: 'bg-transparent border border-dashed border-muted-foreground/40' } as Record<string, string>;

export function Sessions({ go }: { go: (s: Screen) => void }) {
  const [core, state] = useCore();
  const sessions = useDerived((H) => H.sessions().slice().reverse());
  const sid = state.selected || sessions[0]?.meta.sid || null;
  const v = useDerived((H) => sessionView(H, sid), [sid]);
  const [open, setOpen] = React.useState<number | null>(null);
  React.useEffect(() => setOpen(null), [sid]);
  const wide = useMedia('(min-width: 1024px)');
  if (!sessions.length) return <EmptyState title="No sessions yet" text="Each practice section you do with the extension on shows up here, question by question." />;
  const cell = open == null ? null : v?.cells.find((c: any) => c.m.i === open);
  const options = sessions.map((r: any) => ({ value: r.meta.sid, label: `${String(r.meta.startUtc || '').slice(0, 10)} · ${r.meta.exam || ''} ${r.meta.section || ''} · ${r.meta.mock || r.meta.platform || ''}${r.level === 'core' ? ' (backup)' : ''}` }));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto"><h1 className="text-[26px] font-semibold tracking-tight">Sessions</h1><p className="text-sm text-muted-foreground">Every section you practised, question by question.</p></div>
        <div className="w-full sm:w-[420px]"><Select label="Choose a practice session" value={sid || ''} onValueChange={(x) => core.select(x)} options={options} /></div>
      </div>
      {v && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <Card className="p-5">
            <h2 id="sheet-title" className="text-lg font-semibold tracking-tight">{v.title}</h2>
            <div id="sheet-sub" className="mt-2 flex flex-wrap gap-1.5 text-xs">
              <Badge>{[v.exam, v.section].filter(Boolean).join(' ')}</Badge>
              {v.platform && <Badge>{v.platform}</Badge>}
              {v.when && <Badge>{v.when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} · {v.when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</Badge>}
              <Badge>{v.n} questions in {mmss(v.durationMs)}</Badge>
              <Badge tone="solid">{v.judged ? `${v.right} of ${v.judged} right` : `${v.answered} of ${v.n} answered`}</Badge>
              {v.recovered && <Badge tone="warn">Saved after the browser closed</Badge>}
            </div>
            <div id="sheet" className="mt-4"><AnimatedGroup key={sid} preset="blur-slide" className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2"
              variants={{ container: { visible: { transition: { staggerChildren: 0.025 } } } }}>
              {v.cells.map((c: any) => (
                <button key={c.m.i} type="button" onClick={() => setOpen(c.m.i)} aria-label={`Question ${c.m.label}: ${RES[c.state]}, ${mmss(c.m.timeMs)}`}
                  className={cn('q group relative w-full overflow-hidden rounded-xl border bg-background/60 p-3 text-left transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.985]', c.state, open === c.m.i && 'border-foreground/40 ring-[3px] ring-ring/30')}>
                  <Spotlight className="from-foreground/10 via-foreground/5 to-transparent blur-lg" size={140} />
                  <span className="relative flex items-center justify-between text-[11px] font-medium text-muted-foreground"><span>Q{c.m.label}</span><span className={cn('size-2 rounded-full', EDGE[c.state])} /></span>
                  <span className={cn('res relative mt-1.5 block text-sm font-semibold', c.state === 'right' && 'text-good', c.state === 'wrong' && 'text-wrong')}>{RES[c.state]}</span>
                  {c.state !== 'skip' && <span className="ans relative block text-xs text-muted-foreground">{ansText(c.m.final)}{c.state === 'wrong' && c.m.answer != null ? ` → ${ansText(c.m.answer)}` : ''}</span>}
                  <span className="relative mt-1 flex items-center justify-between text-xs tabular-nums"><span>{mmss(c.m.timeMs)}</span>{c.m.changes ? <span className="font-medium text-brand">{c.m.changes}× changed</span> : null}</span>
                  <span className="absolute inset-x-0 bottom-0 h-[3px] bg-muted"><motion.span initial={{ scaleX: 0 }} animate={{ scaleX: c.t }} transition={{ type: 'spring', stiffness: 90, damping: 50 }} className={cn('block h-full origin-left', c.state === 'wrong' ? 'bg-wrong/70' : 'bg-foreground/50')} /></span>
                </button>
              ))}
            </AnimatedGroup></div>
            <p className="mt-4 text-xs text-muted-foreground">The bar under each question shows its time compared with the others. Tap one to see how you worked through it.</p>
          </Card>
          {wide ? (
            <Card id="qdetail" className="sticky top-20 p-5" aria-live="polite">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={open ?? 'none'} initial={{ opacity: 0, x: 12, filter: 'blur(5px)' }} animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, x: -12, filter: 'blur(5px)' }} transition={{ duration: 0.2 }}>
                  {cell ? <QuestionDetail r={v.r} c={cell} /> : <p className="text-sm text-muted-foreground">Choose a question to see how long you read before answering, every answer you picked, and the correct answer.</p>}
                </motion.div>
              </AnimatePresence>
            </Card>
          ) : (
            <Dialog hideTitle open={!!cell} onOpenChange={(o) => !o && setOpen(null)} title={cell ? `Question ${cell.m.label}` : 'Question'}>
              <div id="qdetail">{cell && <QuestionDetail r={v.r} c={cell} />}</div>
            </Dialog>
          )}
        </div>
      )}
      <div className="flex justify-end"><Button variant="ghost" size="sm" onClick={() => go('coach')}>Ask Claude for a coach's report on this session →</Button></div>
    </div>
  );
}

function QuestionDetail({ r, c }: { r: any; c: any }) {
  const [core] = useCore();
  const { m, q, lab } = c;
  const [topic, setTopic] = React.useState(lab.topic || '');
  React.useEffect(() => setTopic(lab.topic || ''), [lab.topic, q.fp]);
  const v = q.fp ? core.H.verdicts.get(q.fp) : null;
  const src = q.fp ? core.H.labels.get(q.fp) : null;
  const also = alsoTags(q, lab.subtopic);
  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-base font-semibold tracking-tight">Question {m.label}</h3>
        <div className="mt-1.5 flex flex-wrap gap-1.5">{[lab.topic, lab.subtopic, lab.difficulty].filter(Boolean).map((t: string) => <Badge key={t}>{t}</Badge>)}{also.length > 0 && <Badge tone="muted">also {also.join(', ')}</Badge>}</div>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">{questionFacts(m).map(([k, val]) => <React.Fragment key={k}><dt className="text-muted-foreground">{k}</dt><dd className="font-medium tabular-nums">{String(val)}</dd></React.Fragment>)}</dl>
      {m.patterns.length > 0 && <div className="flex flex-wrap gap-1.5">{m.patterns.map((p: string) => <Badge key={p} tone="wrong">{PATTERN[p as keyof typeof PATTERN] || p}</Badge>)}</div>}
      {v && <p className={cn('rounded-lg p-3 text-sm', v.verdict === 'disagree' && (v.confidence ?? 1) >= 0.8 ? 'bg-warn/12' : 'bg-muted')}>{v.verdict === 'disagree' ? `Claude disputes the answer key (thinks ${ansText(v.claudeAnswer)}). ${v.note || ''}` : v.verdict === 'agree' ? `Claude agrees with the answer key. ${v.note || ''}` : `Claude could not check this key. ${v.note || ''}`}</p>}
      {q.fp && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-44 flex-1"><Select size="sm" label="Correct topic" value={topic} onValueChange={setTopic} options={[{ value: '', label: 'Choose the right topic…' }, ...[...new Set([...(lab.topic ? [lab.topic] : []), ...core.topicsFor(r.meta.exam || '', r.meta.section || '')])].map((t: string) => ({ value: t, label: t }))]} /></div>
          <Button size="sm" onClick={() => topic && core.setTopic(q.fp, topic, lab.difficulty)}>Save topic</Button>
          <span className="text-xs text-muted-foreground">{src?.source === 'user' ? 'set by you' : src ? `by Claude${src.confidence != null ? `, ${Math.round(src.confidence * 100)}% sure` : ''}` : ''}</span>
        </div>
      )}
      {q.stem && <p className="max-h-48 overflow-auto border-t pt-3 text-sm whitespace-pre-wrap">{q.stem}</p>}
      {q.prompt && <p className="text-sm font-medium whitespace-pre-wrap">{q.prompt}</p>}
      {q.solution && <div><h4 className="text-sm font-semibold">Explanation</h4><p className="mt-1 max-h-48 overflow-auto text-sm whitespace-pre-wrap text-muted-foreground">{q.solution}</p></div>}
    </div>
  );
}
