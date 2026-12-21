import * as React from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Search } from 'lucide-react';
import { Icon } from '@/components/Icon';
import { MorphingDialog, MorphingDialogTrigger, MorphingDialogContainer, MorphingDialogContent, MorphingDialogClose, MorphingDialogTitle, MorphingDialogSubtitle, MorphingDialogImage } from '@/components/motion-primitives/morphing-dialog';
import { AnimatedGroup } from '@/components/motion-primitives/animated-group';
import { Card, Badge, Button, Select, Switch } from '@/components/ui';
import { useCore, useDerived, useKept, useNearScreen, STATE_TONE } from '@/core/react';
import { bankRows, groupQuestions, isEarlyTest, cleanTitle, mmss, ansText, alsoTags, PATTERN, STATUS, MARK } from '@/core/derive';
import { cn } from '@/lib/utils';

const PAGE = 24;
const SORTS = [{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'slowest', label: 'Slowest first' }, { value: 'changes', label: 'Most answer changes' }];
const RESULTS = [{ value: '', label: 'Any result' }, { value: 'wrong', label: 'Wrong' }, { value: 'right', label: 'Right' }, { value: 'skipped', label: 'Skipped' }, { value: 'pending', label: 'No key yet' }, { value: 'disputed', label: 'Key disputed' }];

export function Questions() {
  const [core, state] = useCore();
  const [f, setF] = useKept('bank-filters', { q: '', exam: '', section: '', topic: '', diff: '', status: '', sort: 'newest', old: false, page: 0 });
  const [q, setQ] = React.useState(f.q);
  React.useEffect(() => { const t = setTimeout(() => setF((p) => (p.q === q ? p : { ...p, q, page: 0 })), 200); return () => clearTimeout(t); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const raw = useDerived((H) => bankRows(H, core), [state.imgV]);
  const hiddenOld = raw.filter(isEarlyTest).length;
  const rows = React.useMemo(() => groupQuestions(f.old ? raw : raw.filter((r: any) => !isEarlyTest(r))), [raw, f.old]);
  const uniq = (fn: (r: any) => string) => [...new Set(rows.map(fn).filter(Boolean))].sort().map((v) => ({ value: v, label: v }));
  const set = (k: string) => (v: string) => setF((p) => ({ ...p, [k]: v, page: 0 }));
  const text = f.q.trim().toLowerCase();
  const list = React.useMemo(() => {
    const out = rows.filter((r: any) => (!f.exam || r.exam === f.exam) && (!f.section || r.section === f.section) && (!f.topic || r.topic === f.topic) && (!f.diff || r.difficulty === f.diff) && (!f.status || r.status === f.status)
      && (!text || `${r.q.stem || ''} ${r.q.prompt || ''} ${r.q.title || ''} ${(r.q.options || []).join(' ')} ${r.topic || ''} ${r.subtopic || ''}`.toLowerCase().includes(text)));
    const by: Record<string, (a: any, b: any) => number> = { newest: (a, b) => String(b.date).localeCompare(String(a.date)) || b.q.i - a.q.i, slowest: (a, b) => b.m.timeMs - a.m.timeMs, changes: (a, b) => (b.m.changes || 0) - (a.m.changes || 0), oldest: (a, b) => String(a.date).localeCompare(String(b.date)) };
    return out.sort(by[f.sort] || by.newest);
  }, [rows, f, text]);
  const counts: Record<string, number> = {}; for (const r of list) counts[r.status] = (counts[r.status] || 0) + 1;
  const pages = Math.max(1, Math.ceil(list.length / PAGE)); const page = Math.min(f.page, pages - 1);
  const nAtt = rows.reduce((a: number, r: any) => a + r.attempts.length, 0);
  if (!raw.length) return <EmptyState title="No questions yet" text="Every question you practise appears here with its picture, your answers and the correct one." />;
  return (
    <div id="bankband" className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto"><h1 className="text-[26px] font-semibold tracking-tight">Questions</h1><p id="bank-count" className="text-sm text-muted-foreground">{list.length === rows.length ? `${rows.length.toLocaleString()} question(s) · ${nAtt.toLocaleString()} attempt(s)` : `${list.length.toLocaleString()} of ${rows.length.toLocaleString()} question(s)`}</p></div>
      </div>
      <Card className="p-3">
        <div className="flex flex-wrap gap-2">
          <label className="relative min-w-56 flex-[2_1_14rem]"><span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"><Icon icon={Search} size={15} animate={!!q} /></span><input id="f-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search question text" aria-label="Search question text" className="h-9 w-full rounded-lg border border-input bg-card pr-3 pl-9 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30" /></label>
          <div className="min-w-32 flex-1"><Select label="Exam" value={f.exam} onValueChange={set('exam')} options={[{ value: '', label: 'All exams' }, ...uniq((r) => r.exam)]} /></div>
          <div className="min-w-36 flex-1"><Select label="Section" value={f.section} onValueChange={set('section')} options={[{ value: '', label: 'All sections' }, ...uniq((r) => r.section)]} /></div>
          <div className="min-w-40 flex-1"><Select label="Topic" value={f.topic} onValueChange={set('topic')} options={[{ value: '', label: 'All topics' }, ...uniq((r) => r.topic)]} /></div>
          <div className="min-w-32 flex-1"><Select label="Difficulty" value={f.diff} onValueChange={set('diff')} options={[{ value: '', label: 'Any difficulty' }, ...uniq((r) => r.difficulty)]} /></div>
          <div className="min-w-32 flex-1"><Select label="Result" value={f.status} onValueChange={set('status')} options={RESULTS} /></div>
          <div className="min-w-40 flex-1"><Select label="Sort" value={f.sort} onValueChange={set('sort')} options={SORTS} /></div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 px-1 text-xs text-muted-foreground">
          <span id="bank-sum">{list.length ? Object.entries(STATUS).filter(([k]) => counts[k]).map(([k, v]) => `${counts[k]} ${v.toLowerCase()}`).join(' · ') : 'No questions match.'}</span>
          {hiddenOld > 0 && <label className="ml-auto flex items-center gap-2"><Switch id="f-old" checked={f.old} onCheckedChange={(v: boolean) => setF((p) => ({ ...p, old: v, page: 0 }))} /><span id="f-old-label">Show {hiddenOld} early test recording(s) (before v0.3.1, answers unreliable)</span></label>}
        </div>
      </Card>
      <div id="bank"><AnimatedGroup key={`${page}-${list.length}-${f.sort}`} preset="blur-slide" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" variants={{ container: { visible: { transition: { staggerChildren: 0.03 } } } }}>
        {list.slice(page * PAGE, (page + 1) * PAGE).map((r: any) => <QCard key={r.qid} r={r} />)}
      </AnimatedGroup></div>
      <div className="flex items-center justify-center gap-3">
        <Button id="bank-prev" size="sm" disabled={page === 0} onClick={() => { setF((p) => ({ ...p, page: page - 1 })); scrollTo({ top: 0, behavior: 'smooth' }); }}>Previous</Button>
        <span id="bank-page" className="text-sm text-muted-foreground tabular-nums">Page {page + 1} of {pages}</span>
        <Button id="bank-next" size="sm" disabled={page >= pages - 1} onClick={() => { setF((p) => ({ ...p, page: page + 1 })); scrollTo({ top: 0, behavior: 'smooth' }); }}>Next</Button>
      </div>
    </div>
  );
}

/** The picture for a question: from this browser, or fetched from Drive when the card comes near the screen. */
function usePicture(r: any) {
  const [core, state] = useCore();
  const pick = () => { for (const id of r.qids as string[]) { const u = core.image(id); if (u) return u; } return null; };
  const url = React.useMemo(pick, [state.imgV, r.qid]); // eslint-disable-line react-hooks/exhaustive-deps
  const lazy = !url && (r.qids as string[]).find((id) => core.lazy(id));
  const ref = useNearScreen<HTMLDivElement>(React.useCallback(() => { if (lazy) core.wantPicture(lazy); }, [lazy])); // eslint-disable-line react-hooks/exhaustive-deps
  return { url, waiting: !!lazy, ref };
}

function QCard({ r }: { r: any }) {
  const pic = usePicture(r);
  const title = cleanTitle(r.q).slice(0, 160);
  return (
    <MorphingDialog transition={{ type: 'spring', bounce: 0.05, duration: 0.35 }}>
      <MorphingDialogTrigger className={cn('qcard group flex h-full w-full flex-col overflow-hidden rounded-2xl border bg-card text-left shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-shadow hover:shadow-md', r.status)}>
        <div ref={pic.ref} className="relative h-40 overflow-hidden border-b bg-muted/50">
          {pic.url ? <MorphingDialogImage src={pic.url} alt="" className="h-full w-full object-cover object-top-left transition-transform duration-500 group-hover:scale-[1.03]" />
            : pic.waiting ? <div className="h-full w-full animate-pulse bg-gradient-to-r from-muted via-background to-muted" />
            : <div className="noimg grid h-full place-items-center px-4 text-center text-xs text-muted-foreground">No screenshot (recorded before v0.3)</div>}
          <Badge tone={STATE_TONE[r.status] === 'muted' ? 'muted' : STATE_TONE[r.status]} className="pill absolute top-2.5 left-2.5 bg-background/90 backdrop-blur">{STATUS[r.status as keyof typeof STATUS]}</Badge>
          {r.attempts.length > 1 && <Badge className="absolute top-2.5 right-2.5 bg-background/90 backdrop-blur">{r.attempts.length} attempts {r.attempts.map((a: any) => MARK[a.status as keyof typeof MARK]).join(' ')}</Badge>}
        </div>
        <div className="flex flex-1 flex-col gap-1 p-3.5">
          <MorphingDialogTitle className="text-sm font-semibold tracking-tight">{`${r.exam} ${r.section} · Q${r.q.label ?? r.q.i + 1}`}</MorphingDialogTitle>
          <MorphingDialogSubtitle className="text-xs text-muted-foreground">{[r.topic, r.subtopic, r.difficulty].filter(Boolean).join(' · ') || 'No topic yet'}</MorphingDialogSubtitle>
          <p className="qstem line-clamp-2 text-xs text-foreground/80">{title}</p>
          <p className="mt-auto pt-1 text-[11px] text-muted-foreground tabular-nums">{mmss(r.m.timeMs)} · {r.m.changes || 0} change(s) · {r.date ? new Date(r.date).toLocaleDateString() : ''}</p>
        </div>
      </MorphingDialogTrigger>
      <MorphingDialogContainer>
        <MorphingDialogContent className="pointer-events-auto relative flex max-h-[90dvh] w-[min(980px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border bg-popover shadow-2xl">
          <div id="qdialog" className="overflow-y-auto">
            {pic.url && <MorphingDialogImage src={pic.url} alt="Screenshot of the question as you saw it" className="w-full border-b bg-white" />}
            <div className="space-y-4 p-5">
              <div>
                <MorphingDialogTitle className="text-lg font-semibold tracking-tight">{`${r.exam} ${r.section} · Q${r.q.label ?? r.q.i + 1} · ${STATUS[r.status as keyof typeof STATUS]}`}</MorphingDialogTitle>
                <MorphingDialogSubtitle className="mt-1 text-sm text-muted-foreground">{[r.topic, r.subtopic ? `${r.subtopic}${alsoTags(r.q, r.subtopic).length ? ` (also ${alsoTags(r.q, r.subtopic).join(', ')})` : ''}` : null, r.difficulty, r.rec.meta?.mock, r.date ? new Date(r.date).toLocaleString() : ''].filter(Boolean).join(' · ')}</MorphingDialogSubtitle>
              </div>
              <Detail r={r} />
            </div>
          </div>
          <MorphingDialogClose className="absolute top-3 right-3 grid size-8 place-items-center rounded-md bg-background/80 text-muted-foreground backdrop-blur hover:text-foreground" />
        </MorphingDialogContent>
      </MorphingDialogContainer>
    </MorphingDialog>
  );
}

function Detail({ r }: { r: any }) {
  const [core] = useCore();
  const v = r.q.fp ? core.H.verdicts.get(r.q.fp) : null;
  const facts = [['Your final answer', ansText(r.m.final)], ['Correct answer', (r.m.answer ?? r.q.answer) == null ? 'not known yet' : ansText(r.m.answer ?? r.q.answer)], ['Answers, in order', (r.m.trail || []).map(ansText).join(' → ') || 'none'], ['Total time', mmss(r.m.timeMs)], ['Before first answer', r.m.readMs == null ? '—' : mmss(r.m.readMs)], ['Times opened', r.m.visits ?? '—']];
  return (
    <div className="space-y-4 text-sm">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">{facts.map(([k, val]) => <div key={k} className="rounded-xl border bg-muted/30 px-3 py-2"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="mt-0.5 font-medium tabular-nums">{String(val)}</dd></div>)}</dl>
      {(r.m.patterns || []).length > 0 && <div className="flex flex-wrap gap-1.5">{r.m.patterns.map((p: string) => <Badge key={p} tone="wrong">{PATTERN[p as keyof typeof PATTERN] || p}</Badge>)}</div>}
      {v && <p className="rounded-lg bg-muted p-3">Claude on the answer key: {v.verdict}{v.claudeAnswer != null ? ` (thinks ${ansText(v.claudeAnswer)})` : ''}. {v.note || ''}</p>}
      {r.attempts.length > 1 && (
        <div><h4 className="mb-2 font-semibold">Your {r.attempts.length} attempts</h4>
          <div className="overflow-x-auto rounded-xl border"><table className="w-full text-xs"><thead className="bg-muted/50 text-muted-foreground"><tr><th className="px-3 py-2 text-left font-medium">When</th><th className="px-3 py-2 text-left font-medium">Result</th><th className="px-3 py-2 text-left font-medium">Answer</th><th className="px-3 py-2 text-right font-medium">Time</th><th className="px-3 py-2 text-left font-medium">Path</th></tr></thead>
            <tbody>{r.attempts.map((a: any) => <tr key={a.qid} className="border-t"><td className="px-3 py-2">{a.date ? new Date(a.date).toLocaleString() : ''}</td><td className="px-3 py-2">{STATUS[a.status as keyof typeof STATUS]}</td><td className="px-3 py-2">{ansText(a.m.final)}</td><td className="px-3 py-2 text-right tabular-nums">{mmss(a.m.timeMs)}</td><td className="px-3 py-2">{(a.m.trail || []).map(ansText).join(' → ') || '—'}</td></tr>)}</tbody></table></div>
        </div>
      )}
      {r.q.prompt ? <>
        {r.q.stem && <p className="max-h-60 overflow-auto rounded-xl border p-3 whitespace-pre-wrap">{r.q.stem}</p>}
        <p className="font-medium whitespace-pre-wrap">{r.q.prompt}</p>
      </> : <>
        {r.q.passage && <p className="max-h-60 overflow-auto rounded-xl border p-3 whitespace-pre-wrap">{r.q.passage}</p>}
        {r.q.stem && <p className="whitespace-pre-wrap">{r.q.stem}</p>}
      </>}
      {(r.q.options || []).length > 0 && <ol className="list-[upper-alpha] space-y-1 pl-6">{r.q.options.map((o: string, i: number) => <li key={i}>{o}</li>)}</ol>}
      {r.q.solution && <p className="text-muted-foreground"><b className="text-foreground">Solution: </b>{r.q.solution}</p>}
      {r.q.url && /^https:\/\//.test(r.q.url) && <a href={r.q.url} target="_blank" rel="noopener" className="inline-flex text-sm font-medium text-brand underline-offset-4 hover:underline">Open the original page ↗</a>}
    </div>
  );
}
