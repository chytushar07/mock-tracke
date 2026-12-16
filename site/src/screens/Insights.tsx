import * as React from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Clock } from 'lucide-react';
import { Icon } from '@/components/Icon';
import { motion, AnimatePresence } from 'motion/react';
import { Card, CardHeader, Badge, Select, Switch, Tabs, TabsList, TabsTrigger, Tip } from '@/components/ui';
import { TrendChart } from '@/components/charts';
import { useCore, useDerived, useKept } from '@/core/react';
import { overview, topicRows, timingView, patternsView, trendView, healthView, pct, mmss } from '@/core/derive';
import { Reveal } from './Today';
import { cn } from '@/lib/utils';

const COLS = [['sec', 'Section'], ['topic', 'Topic'], ['n', 'Qs'], ['accuracy', 'Right'], ['smoothed', 'Adjusted'], ['avgTimeS', 'Avg time'], ['wrong', 'Why wrong'], ['priority', 'Marks lost']] as const;
const WHY = [{ value: '', label: 'Any reason wrong' }, { value: 'concept', label: "Mostly didn't know" }, { value: 'time', label: 'Mostly time' }, { value: 'careless', label: 'Mostly changed away' }];

export function Insights() {
  const [core] = useCore();
  const ov = useDerived(overview);
  const all = useDerived((H) => topicRows(H, ov.agg), [ov]);
  const tv = useDerived(timingView);
  const pv = useDerived(() => patternsView(ov.agg), [ov]);
  const trend = useDerived(() => trendView(ov.agg), [ov]);
  const health = useDerived((H) => healthView(H, ov.agg, core.diagnostics()), [ov]);
  const secs = [...new Set(all.map((r) => r.sec))].sort();
  const [st, setSt] = useKept('topics', { sec: '', q: '', why: '', few: false, sort: 'priority', dir: -1 });
  const sec = secs.includes(st.sec) ? st.sec : '';
  const q = st.q.trim().toLowerCase();
  const rows = all.filter((r) => (!sec || r.sec === sec) && (!q || r.topic.toLowerCase().includes(q)) && (!st.few || !r.lowData) && (!st.why || r.main === st.why))
    .sort((a: any, b: any) => { const val = (r: any) => (st.sort === 'sec' || st.sort === 'topic' ? r[st.sort] : st.sort === 'wrong' ? r.c.wrong : r[st.sort] ?? -Infinity); const x = val(a), y = val(b); const d = typeof x === 'string' ? x.localeCompare(y) : x - y; return d * st.dir || b.priority - a.priority || b.n - a.n; })
    .slice(0, 80);
  const maxP = Math.max(1, ...rows.map((r) => r.priority));
  const sortBy = (k: string) => setSt((p) => (p.sort === k ? { ...p, dir: -p.dir } : { ...p, sort: k, dir: ['sec', 'topic', 'accuracy', 'smoothed'].includes(k) ? 1 : -1 }));
  const timing = tv.filter((t) => !sec || t.name === sec);
  if (!ov.sessions) return <EmptyState title="No insights yet" text="Insights appear once you have practised a few questions: topics, timing, common mistakes and your weekly trend." />;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto"><h1 className="text-[26px] font-semibold tracking-tight">Insights</h1><p className="text-sm text-muted-foreground">Where marks are lost, how your time goes, and how you're trending.</p></div>
        {secs.length > 1 && (
          <div className="-mx-1 max-w-full overflow-x-auto px-1 pb-1"><Tabs value={sec || 'all'} onValueChange={(v: string) => setSt((p) => ({ ...p, sec: v === 'all' ? '' : v }))}>
            <TabsList id="t-sec">
              <TabsTrigger value="all">All</TabsTrigger>
              {secs.map((s) => <TabsTrigger key={s} value={s}>{s}</TabsTrigger>)}
            </TabsList>
          </Tabs></div>
        )}
      </div>

      <Reveal>
        <Card>
          <CardHeader title="All topics" sub="Right = share you got right; Adjusted evens it out where you've done only a few; Marks lost ≈ how much the topic costs you." />
          <div className="flex flex-wrap items-center gap-2 px-5 pt-4">
            <input id="t-q" type="search" value={st.q} onChange={(e) => setSt((p) => ({ ...p, q: e.target.value }))} placeholder="Filter topics" aria-label="Filter topics" className="h-9 min-w-44 flex-[2_1_12rem] rounded-lg border border-input bg-card px-3 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30" />
            <div className="min-w-44 flex-1"><Select label="Main reason wrong" value={st.why} onValueChange={(v) => setSt((p) => ({ ...p, why: v }))} options={WHY} /></div>
            <label className="flex items-center gap-2 text-sm text-muted-foreground"><Switch id="t-few" checked={st.few} onCheckedChange={(v: boolean) => setSt((p) => ({ ...p, few: v }))} />Hide topics with few questions</label>
            <span id="t-count" className="ml-auto text-xs text-muted-foreground">{rows.length === all.length ? `${all.length} topics` : `${rows.length} of ${all.length} topics`}</span>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table id="topics" className="w-full min-w-[720px] text-sm">
              <thead><tr className="border-y bg-muted/40 text-xs text-muted-foreground">
                {COLS.map(([k, l]) => <th key={k} data-sort={k} aria-sort={st.sort === k ? (st.dir > 0 ? 'ascending' : 'descending') : undefined} onClick={() => sortBy(k)} className={cn('cursor-pointer px-3 py-2 font-medium whitespace-nowrap select-none hover:text-foreground', ['n', 'accuracy', 'smoothed', 'avgTimeS'].includes(k) ? 'text-right' : 'text-left', st.sort === k && 'text-foreground')}>{l}{st.sort === k ? (st.dir > 0 ? ' ↑' : ' ↓') : ''}</th>)}
              </tr></thead>
              <tbody>
                <AnimatePresence initial={false}>
                  {rows.map((r) => (
                    <motion.tr key={r.key} layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ type: 'spring', stiffness: 500, damping: 40 }} className="border-b last:border-0 hover:bg-muted/40">
                      <td className="px-3 py-2.5 text-muted-foreground">{r.sec}</td>
                      <td className="px-3 py-2.5 font-medium">{r.topic}{r.lowData && <Badge className="ml-2">few questions</Badge>}{r.noLongerOnGmat && <Badge className="ml-2" tone="warn">not on the GMAT now</Badge>}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.n}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{pct(r.accuracy)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{pct(r.smoothed)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{mmss(r.avgTimeS * 1000)}</td>
                      <td className="px-3 py-2.5">{r.c.wrong ? (
                        <Tip content={`${r.c.wrong} wrong or unanswered: ${r.c.concept} didn't know how, ${r.c.time} time or rushing, ${r.c.careless} changed a right answer`}>
                          <span className="why flex h-2 w-24 overflow-hidden rounded-full bg-muted">{(['concept', 'time', 'careless'] as const).map((k) => r.c[k] ? <i key={k} className={cn('block h-full', k === 'concept' ? 'bg-wrong' : k === 'time' ? 'bg-warn' : 'bg-muted-foreground/60')} style={{ width: `${(r.c[k] / r.c.wrong) * 100}%` }} /> : null)}</span>
                        </Tip>) : null}</td>
                      <td className="w-40 px-3 py-2.5"><Tip content={`≈${r.priority} marks lost`}><span className="block h-2 rounded-full bg-muted"><motion.i initial={{ width: 0 }} animate={{ width: `${(r.priority / maxP) * 100}%` }} transition={{ type: 'spring', stiffness: 90, damping: 50 }} className="block h-full rounded-full bg-brand" /></span></Tip></td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              </tbody>
            </table>
            {!all.length && <p id="topics-empty" className="p-5 text-sm text-muted-foreground">Topics appear once questions are classified.</p>}
          </div>
          <div className="flex flex-wrap gap-3 px-5 py-3 text-xs text-muted-foreground"><span className="flex items-center gap-1.5"><i className="size-2 rounded-sm bg-wrong" />didn't know how</span><span className="flex items-center gap-1.5"><i className="size-2 rounded-sm bg-warn" />time or rushing</span><span className="flex items-center gap-1.5"><i className="size-2 rounded-sm bg-muted-foreground/60" />changed a right answer</span></div>
        </Card>
      </Reveal>

      <div className="grid gap-5 lg:grid-cols-2">
        <Reveal>
          <Card id="timing" className="h-full">
            <CardHeader title={<span className="flex items-center gap-2"><Icon icon={Clock} size={16} animate />Time per question</span>} sub="The GMAT gives 45 minutes a section: about 2:09 a question in Quant, 1:57 in Verbal, 2:15 in Data Insights." />
            <div className="grid gap-3 p-5 pt-4">
              {timing.length ? timing.map((t) => (
                <div key={t.key} className="tm rounded-xl border bg-background/60 p-4">
                  <div className="flex items-baseline justify-between"><h3 className="text-sm font-semibold">{t.name}</h3><span className="text-xs text-muted-foreground">{t.n} questions</span></div>
                  {t.paceS && <div className="mt-2 h-1.5 rounded-full bg-muted"><motion.i initial={{ width: 0 }} whileInView={{ width: `${Math.min(100, (t.medianS / (t.paceS * 1.6)) * 100)}%` }} viewport={{ once: true }} transition={{ type: 'spring', stiffness: 90, damping: 50 }} className={cn('block h-full rounded-full', t.medianS > t.paceS ? 'bg-warn' : 'bg-good')} /></div>}
                  <ul className="mt-3 space-y-1.5 text-sm">{t.lines.map((l, i) => <li key={i} className={cn('flex gap-2', l.flag ? 'font-medium' : 'text-muted-foreground')}><span className={cn('mt-[7px] size-1.5 shrink-0 rounded-full', l.flag ? 'bg-wrong' : 'bg-muted-foreground/40')} />{l.text}</li>)}</ul>
                </div>
              )) : <p className="text-sm text-muted-foreground">This appears after you have done a few questions.</p>}
            </div>
          </Card>
        </Reveal>
        <div className="grid content-start gap-5">
          <Reveal>
            <Card>
              <CardHeader title="Common mistakes" />
              <div id="patterns" className="space-y-3 p-5 pt-4">
                {pv.length ? pv.map((p) => (
                  <div key={p.key} className="text-sm">
                    <div className="flex justify-between gap-3"><span>{p.name}</span><b className="tabular-nums">{p.n}</b></div>
                    <div className="mt-1.5 h-1.5 rounded-full bg-muted"><motion.i initial={{ width: 0 }} whileInView={{ width: `${p.share * 100}%` }} viewport={{ once: true }} transition={{ type: 'spring', stiffness: 90, damping: 50 }} className="block h-full rounded-full bg-foreground/70" /></div>
                  </div>
                )) : <p className="text-sm text-muted-foreground">No repeated mistakes yet.</p>}
              </div>
            </Card>
          </Reveal>
          <Reveal>
            <Card>
              <CardHeader title="Share right, week by week" />
              <div className="p-5 pt-3"><TrendChart series={trend.series} weeks={trend.weeks} /></div>
            </Card>
          </Reveal>
          {(health.length > 0 || core.diagnostics().length > 0) && (
            <Reveal>
              <Card id="healthbox">
                <CardHeader title="Problems in your recordings" />
                <ul id="health" className="list-disc space-y-1 p-5 pt-3 pl-10 text-sm text-muted-foreground">{health.map((h) => <li key={h}>{h}</li>)}</ul>
              </Card>
            </Reveal>
          )}
        </div>
      </div>
    </div>
  );
}
