import * as React from 'react';
import { RoadCard } from '@/components/Road';
import { hasFeature } from '@/core/features';
import { CountingNumber } from '@animate-ui/react/primitives/texts/counting-number';
import { TextEffect } from '@/components/motion-primitives/text-effect';
import { motion } from 'motion/react';
import { Spotlight } from '@/components/motion-primitives/spotlight';
import { InView } from '@/components/motion-primitives/in-view';
import { Card, CardHeader, Badge, Button, Tip, Select, Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '@/components/ui';
import { StreakCard } from '@/components/StreakCard';
import { Recordings, Alerts } from '@/components/Recordings';
import { ScoreChart } from '@/components/charts';
import { Cat } from '@/components/Cat';
import { RedoCard } from '@/components/Redo';
import { UnprocessedCard } from '@/components/Unprocessed';
import { useCore, useDerived, keep, type Screen } from '@/core/react';
import { overview, nextView, pct, mmss, SEC_NAME } from '@/core/derive';
import { cn } from '@/lib/utils';

const hello = () => { const h = new Date().getHours(); return h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
export const reveal = { hidden: { opacity: 0, y: 10, filter: 'blur(4px)' }, visible: { opacity: 1, y: 0, filter: 'blur(0px)' } };
export const revealT = { type: 'spring' as const, stiffness: 200, damping: 26 };
/** One card of a group arriving: blur and rise on animate-ui's entrance spring, a little after the one before. */
function Pop({ i, className, children }: { i: number; className?: string; children: React.ReactNode }) {
  return <motion.div className={className} initial={reveal.hidden} animate={reveal.visible} transition={{ ...revealT, delay: 0.05 + i * 0.06 }}>{children}</motion.div>;
}
export function Reveal({ children, className, delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  return <InView variants={reveal} transition={{ ...revealT, delay }} viewOptions={{ once: true, margin: '0px 0px -40px 0px' }}><div className={className}>{children}</div></InView>;
}

export function Today({ go, streak }: { go: (s: Screen) => void; streak: any }) {
  const [, state] = useCore();
  const ov = useDerived(overview);
  const nx = useDerived((H) => nextView(H, ov.agg), [ov]);
  const empty = ov.sessions === 0;
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 sm:gap-4">
       {!empty && <motion.div initial={{ opacity: 0, scale: 0.6, rotate: -8 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 16, delay: 0.1 }} className="shrink-0">
        <Cat className="h-16 w-[4.5rem] sm:h-[4.6rem] sm:w-20" hearts={streak.doneToday} title="The Mock Tracker cat saying hello" />
       </motion.div>}
       <div className="min-w-0">
        <TextEffect as="h1" per="word" preset="fade-in-blur" className="text-[28px] leading-tight font-semibold tracking-tight sm:text-[34px]">{`${hello()}, ${state.profile}`}</TextEffect>
        <p className="mt-1 text-sm text-muted-foreground">{empty ? (state.loaded ? 'Your practice shows up here once the extension has recorded some.' : 'Loading your history…') : nx.steps.length ? 'Here is where you stand and what to work on next.' : 'Here is where you stand.'}</p>
       </div>
      </div>
      <Alerts onLaptops={() => { keep('settings-open', ['laptops']); go('settings'); }} />
      <UnprocessedCard />
      {empty ? <Empty loaded={state.loaded} /> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-[1.3fr_1fr_1fr_1fr] lg:grid-rows-2">
            <Pop i={0} className="col-span-2 lg:col-span-1 lg:row-span-2"><StreakCard s={streak} className="h-full" /></Pop>
            <Pop i={1}><Kpi id="kpi-questions" label="Questions practised" value={ov.questions} tip="Every question the extension recorded, counting each attempt." /></Pop>
            <Pop i={2}><Kpi id="kpi-acc" label="Right" value={ov.accuracy == null ? null : Math.round(ov.accuracy * 100)} suffix="%" tip="Share right of the questions whose correct answer is known (disputed keys left out)." /></Pop>
            <Pop i={3}><Kpi id="kpi-avg" label="Avg time per question" value={ov.avgMs == null ? null : Math.round(ov.avgMs / 1000)} format="time"
              sub={ov.avgBySection.length > 1 ? <span className="flex flex-wrap gap-x-2">{ov.avgBySection.map((x) => <span key={x.name} className={x.paceS && x.avgS > x.paceS ? 'text-wrong' : ''}>{x.name === 'Data Insights' ? 'DI' : x.name} {mmss(x.avgS * 1000)}</span>)}</span> : undefined}
              tip={`Average over the ${ov.timedN.toLocaleString()} questions you answered. ${ov.avgBySection.map((x) => `${x.name}: ${mmss(x.avgS * 1000)} over ${x.n}${x.paceS ? ` (exam pace ${mmss(x.paceS * 1000)})` : ''}`).join('. ')}. Well under the exam's pace and getting many wrong can mean rushing.`} /></Pop>
            <Pop i={4}><Kpi id="kpi-sessions" label="Practice sessions" value={ov.sessions} tip="Sections recorded: a long run is saved in parts of 15 questions." /></Pop>
            <Pop i={5} className="col-span-2"><Kpi id="kpi-score" label={ov.projection ? `Expected score · target ${ov.target}` : 'Expected exam score'} value={ov.projection?.projected ?? null} tip={ov.projection ? 'The average of your last three official GMAT practice exams.' : 'Needs an official GMAT practice exam: add one under Practice test scores.'} /></Pop>
          </div>
          <div id="kpi-split" className="flex flex-wrap gap-2">
            {ov.split.map((x) => <span key={x.key} className="rounded-full border bg-card px-3 py-1 text-xs shadow-xs"><b className="font-semibold">{x.name}</b><span className="text-muted-foreground"> · {x.n} questions{x.accuracy == null ? '' : ` · ${pct(x.accuracy)} right`}</span></span>)}
          </div>
          {hasFeature('road705', state.profile) && <Reveal><RoadCard /></Reveal>}
          <Reveal><Next nx={nx} /></Reveal>
          <Reveal><RedoCard /></Reveal>
          <Reveal><Scores /></Reveal>
        </>
      )}
      <Reveal><Recordings compact={!empty} /></Reveal>
    </div>
  );
}

function Kpi({ id, label, value, suffix = '', tip, format, sub }: { id: string; label: string; value: number | null; suffix?: string; tip: string; format?: 'time'; sub?: React.ReactNode }) {
  return (
    <Card className="group h-full overflow-hidden p-5">
      <Spotlight className="from-foreground/10 via-foreground/5 to-transparent blur-xl" size={180} />
      <Tip content={tip}><p className="relative w-fit cursor-help text-xs font-medium tracking-wide text-muted-foreground uppercase decoration-dotted underline-offset-4 group-hover:underline">{label}</p></Tip>
      <div className="relative mt-2 text-3xl font-semibold tracking-tight tabular-nums">
        <b id={id} className="font-semibold" data-value={value ?? ''}>{value == null ? '–' : format === 'time' ? <>{`${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`}</> : <><CountingNumber number={value} fromNumber={0} thousandSeparator="," transition={{ stiffness: 90, damping: 50 }} />{suffix}</>}</b>
      </div>
      {sub && <div className="relative mt-1.5 text-xs text-muted-foreground tabular-nums">{sub}</div>}
    </Card>
  );
}

const KIND = { topic: { dot: 'bg-wrong', label: 'Topic' }, timing: { dot: 'bg-warn', label: 'Timing' }, score: { dot: 'bg-good', label: 'Score' } } as Record<string, { dot: string; label: string }>;
function Next({ nx }: { nx: { steps: any[]; sub: string } }) {
  return (
    <Card id="nextband">
      <CardHeader title="What to work on next" sub={<span id="next-sub">{nx.sub}</span>} />
      <ol id="next" className="grid gap-2.5 p-5 pt-4 md:grid-cols-2">
        {nx.steps.map((st, i) => (
          <li key={st.title} className={cn('group relative overflow-hidden rounded-xl border bg-background/60 p-4', i === 0 && 'md:col-span-2')}>
            <Spotlight className="from-brand/15 via-brand/5 to-transparent blur-xl" size={260} />
            <div className="relative flex items-center gap-2 text-xs text-muted-foreground"><span className={cn('size-1.5 rounded-full', KIND[st.kind]?.dot || 'bg-brand')} />{i === 0 ? 'Most marks lost here' : KIND[st.kind]?.label || 'Next'}</div>
            <b className="relative mt-1.5 block text-[15px] font-semibold tracking-tight">{st.title}</b>
            <p className="relative mt-1 text-sm text-muted-foreground">{st.why}</p>
            <p className="relative mt-2 text-sm font-medium">What to do: {st.todo}</p>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function Scores() {
  const [core] = useCore();
  const live = useDerived((H) => H.liveScores());
  const ov = useDerived(overview);
  const p = ov.projection; const target = ov.target;
  const [err, setErr] = React.useState('');
  const [tgt, setTgt] = React.useState(String(target));
  React.useEffect(() => setTgt(String(target)), [target]);
  const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
  const [f, setF] = React.useState({ date: today, kind: 'official', provider: '', total: '', q: '', v: '', di: '' });
  const num = (v: string) => (v.trim() === '' ? undefined : Number(v));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    const r = await core.addScore({ date: f.date, kind: f.kind, provider: f.provider.trim(), total: num(f.total), q: num(f.q), v: num(f.v), di: num(f.di) });
    if (!r.ok) { setErr(r.error); return; }
    setErr(''); setF((p) => ({ ...p, provider: '', total: '', q: '', v: '', di: '' })); // only the score fields: a date typed meanwhile stays
  };
  const input = 'h-9 w-full rounded-lg border border-input bg-card px-3 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30';
  return (
    <Card id="scoreband">
      <CardHeader title="Practice test scores" sub="Your expected exam score comes from official GMAT practice exams only, because only those are scored like the real exam."
        action={<label className="flex items-center gap-2 text-sm text-muted-foreground">Target<input id="sc-target" type="number" min={205} max={805} step={10} value={tgt} onChange={(e) => setTgt(e.target.value)} onBlur={async () => { const r = await core.setTarget(Number(tgt)); if (!r.ok) { setErr(r.error); setTgt(String(target)); } else setErr(''); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} className={cn(input, 'w-20 text-center')} /></label>} />
      <div className="px-5 pt-3">
        <div id="sc-proj" className="text-sm">
          {p ? (
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-3xl font-semibold tracking-tight tabular-nums">{p.projected}</span>
              <span className="text-muted-foreground">{Math.min(3, p.n) === 1 ? 'from your only official practice exam' : `average of your last ${Math.min(3, p.n)} official exams (${p.low}–${p.high})`}</span>
              <Badge tone={p.gap > 0 ? 'brand' : 'right'}>{p.gap > 0 ? `${p.gap} below target` : 'meets your target'}</Badge>
              {p.n > 1 && p.trendPerMock ? <Badge tone={p.trendPerMock > 0 ? 'right' : 'wrong'}>{p.trendPerMock > 0 ? '+' : ''}{p.trendPerMock} per test</Badge> : null}
              {p.weakest && <p className="w-full text-muted-foreground">Lowest section in your latest score report: {SEC_NAME[p.weakest as keyof typeof SEC_NAME]}. All three count equally, so it holds your total down.</p>}
            </div>
          ) : <p className="text-muted-foreground">{live.length ? 'No official GMAT practice exam yet. Tests from other companies show on the chart but are not used.' : 'Add the score from each full practice test you take.'}</p>}
        </div>
        {live.length > 0 && <div className="mt-4"><ScoreChart live={live} target={target} /></div>}
      </div>
      <Accordion type="single" collapsible defaultValue={live.length ? undefined : 'add'} className="px-5">
        <AccordionItem value="add" className="border-b-0">
          <AccordionTrigger id="sc-add">Add a practice test score</AccordionTrigger>
          <AccordionContent>
            <form id="sc-form" noValidate onSubmit={save} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="grid gap-1 text-xs text-muted-foreground">Date<input id="sc-date" type="date" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} className={input} /></label>
              <label className="grid gap-1 text-xs text-muted-foreground">Type of test<Select label="Type of test" value={f.kind} onValueChange={(v) => setF({ ...f, kind: v })} options={[{ value: 'official', label: 'Official GMAT exam' }, { value: 'other', label: 'Another company' }]} /></label>
              <label className="col-span-2 grid gap-1 text-xs text-muted-foreground">Name (optional)<input id="sc-provider" placeholder="e.g. Official Exam 3" value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })} className={input} /></label>
              <label className="grid gap-1 text-xs text-muted-foreground">Total<input id="sc-total" type="number" placeholder="655" value={f.total} onChange={(e) => setF({ ...f, total: e.target.value })} className={input} /></label>
              <label className="grid gap-1 text-xs text-muted-foreground">Quant<input id="sc-q" type="number" placeholder="60–90" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} className={input} /></label>
              <label className="grid gap-1 text-xs text-muted-foreground">Verbal<input id="sc-v" type="number" placeholder="60–90" value={f.v} onChange={(e) => setF({ ...f, v: e.target.value })} className={input} /></label>
              <label className="grid gap-1 text-xs text-muted-foreground">Data Insights<input id="sc-di" type="number" placeholder="60–90" value={f.di} onChange={(e) => setF({ ...f, di: e.target.value })} className={input} /></label>
              <div className="col-span-2 flex items-center gap-3 sm:col-span-4"><Button type="submit" variant="primary">Save score</Button><p id="sc-err" aria-live="polite" className="text-sm text-wrong">{err}</p></div>
            </form>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
      {live.length > 0 && (
        <ul id="sc-list" className="divide-y border-t px-5 text-sm">
          {live.slice().reverse().map((sc: any) => (
            <li key={sc.id} className="flex items-center gap-3 py-2.5">
              <span className="w-24 shrink-0 text-muted-foreground tabular-nums">{sc.date}</span>
              <span className="min-w-0 flex-1 truncate">{sc.kind === 'official' ? 'Official exam' : 'Other company'}{sc.provider ? ` · ${sc.provider}` : ''}</span>
              <span className="text-xs text-muted-foreground">{['q', 'v', 'di'].filter((k) => Number.isInteger(sc[k])).map((k) => `${SEC_NAME[k as keyof typeof SEC_NAME]} ${sc[k]}`).join(' · ')}</span>
              <b className="w-12 text-right font-semibold tabular-nums">{sc.total}</b>
              <Button size="sm" variant="ghost" onClick={() => core.removeScore(sc.id)}>Delete</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="h-2" />
    </Card>
  );
}

function Empty({ loaded }: { loaded: boolean }) {
  return (
    <Card id="empty" className="overflow-hidden p-6 text-center sm:p-10">
      <Cat className="mx-auto h-32 w-36" hearts={false} title="A cat waiting for your first practice" />
      <h2 className="mt-3 text-lg font-semibold tracking-tight">{loaded ? 'Your first practice session appears here' : 'Getting your history…'}</h2>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">Practise with the Mock Tracker extension switched on, then choose your MockTracker folder below. Each section becomes a sheet you can go through question by question.</p>
    </Card>
  );
}
