import * as React from 'react';
import { Cat } from '@/components/Cat';
import { EmptyState } from '@/components/EmptyState';
import { Sparkles, Copy, Check } from 'lucide-react';
import { Icon } from '@/components/Icon';
import { AnimatePresence, motion } from 'motion/react';
import { ShimmeringText } from '@animate-ui/react/primitives/texts/shimmering';
import { Card, CardHeader, Button, Select, Badge } from '@/components/ui';
import { useCore, useDerived, type Screen } from '@/core/react';
import { Reveal } from './Today';

function Markdown({ md }: { md: string }) {
  const out: React.ReactNode[] = []; let list: string[] = [];
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/).map((p, i) => (/^\*\*[^*]+\*\*$/.test(p) ? <strong key={i}>{p.slice(2, -2)}</strong> : p));
  const flush = () => { if (list.length) { out.push(<ul key={out.length} className="my-2 list-disc space-y-1 pl-5">{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>); list = []; } };
  for (const raw of md.split('\n')) {
    const line = raw.trimEnd();
    if (/^#{1,4}\s/.test(line)) { flush(); out.push(<h3 key={out.length} className="mt-5 mb-1 text-[15px] font-semibold tracking-tight first:mt-0">{line.replace(/^#+\s*/, '')}</h3>); }
    else if (/^\s*[-*]\s+/.test(line)) list.push(line.replace(/^\s*[-*]\s+/, ''));
    else if (line.trim()) { flush(); out.push(<p key={out.length} className="my-2">{inline(line)}</p>); }
  }
  flush();
  return <div className="text-sm leading-relaxed">{out}</div>;
}

export function Coach({ go }: { go: (s: Screen) => void }) {
  const [core, s] = useCore();
  const sessions = useDerived((H) => H.sessions().slice().reverse());
  const sid = s.selected || sessions[0]?.meta.sid || null;
  const reports = useDerived((H) => H.reports.slice().reverse().slice(0, 12));
  const waiting = useDerived((H) => H.unlabeled(100000).length);
  const toCheck = useDerived((H) => H.toVerify(1).length);
  const [copied, setCopied] = React.useState(false);
  const ai = core.aiReady();
  const copy = async () => {
    if (!sid) return; const p = core.reportPrompt(sid);
    try { await navigator.clipboard.writeText(p); setCopied(true); setTimeout(() => setCopied(false), 1800); core.setReportNote(`Prompt copied (${Math.round(p.length / 1024)} KB). Paste it into a new chat on claude.ai.`); }
    catch { core.showReport('Copying was blocked here. Use "Write report" instead, or copy from a browser that allows it.'); }
  };
  if (!sessions.length) return <EmptyState title="Nothing to coach yet" text="The coach needs at least one recorded session. Practise with the extension on and come back." />;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto"><h1 className="text-[26px] font-semibold tracking-tight">Coach</h1><p className="text-sm text-muted-foreground">Claude reads a session against your whole history and tells you what to drill.</p></div>
        <div className="w-full sm:w-[420px]"><Select label="Session for the report" value={sid || ''} onValueChange={(x) => core.select(x)} options={sessions.map((r: any) => ({ value: r.meta.sid, label: `${String(r.meta.startUtc || '').slice(0, 10)} · ${r.meta.exam || ''} ${r.meta.section || ''} · ${r.meta.mock || r.meta.platform || ''}` }))} /></div>
      </div>
      <Reveal>
        <Card id="fold-report" className="overflow-hidden">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-brand-soft/80 to-transparent" />
          <div className="relative flex flex-wrap items-start gap-3 p-5">
            <div className="min-w-0 flex-1"><h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight"><Icon icon={Sparkles} size={17} animate={s.report.working} loop={s.report.working} className="text-brand" />Coach's report</h2>
              <p id="reportnote" className="mt-1 text-sm text-muted-foreground">{s.report.note || (ai ? 'About a minute. It uses your Claude key or claude.ai.' : <>Add a Claude key in <button type="button" className="font-medium text-foreground underline underline-offset-4" onClick={() => go('settings')}>Settings</button>, or copy the prompt and paste it into claude.ai.</>)}</p></div>
            <div className="flex gap-2">
              <Button id="copybtn" onClick={copy} disabled={!sid}>{copied ? <Icon icon={Check} size={16} animate /> : <Icon icon={Copy} size={16} animateOnHover />}{copied ? 'Copied' : 'Copy prompt'}</Button>
              <Button id="reportbtn" variant="brand" onClick={core.writeReport} disabled={!ai || !sid || s.busy}>Write report</Button>
            </div>
          </div>
          <div id="report" className="relative min-h-24 border-t px-5 py-4">
            <AnimatePresence mode="wait">
              {s.report.working && !s.report.text ? <motion.div key="w" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}><ShimmeringText text="Claude is reading this section against your whole history…" className="text-sm" /></motion.div>
                : s.report.text ? <motion.div key={s.report.text.slice(0, 40)} initial={{ opacity: 0, y: 6, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}><Markdown md={s.report.text} /></motion.div>
                : <motion.div key="e" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-3 text-sm text-muted-foreground"><Cat className="h-12 w-14 shrink-0" hearts={false} waving={false} title="A cat waiting for the report" />No report for this session yet. Press Write report, or copy the prompt.</motion.div>}
            </AnimatePresence>
          </div>
          {reports.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t px-5 py-3"><span className="text-xs text-muted-foreground">Earlier reports</span>
              <span id="reports" className="flex flex-wrap gap-1.5">{reports.map((r: any) => { const sess = core.H.byId.get(r.sid); return <button key={r.at} type="button" className="replink rounded-full border bg-card px-2.5 py-1 text-xs shadow-xs hover:bg-accent" onClick={() => core.showReport(r.text || r.summary)}>{new Date(r.at).toLocaleDateString()} · {sess ? `${sess.meta.exam} ${sess.meta.section}` : 'section'}</button>; })}</span>
            </div>
          )}
        </Card>
      </Reveal>
      <Reveal>
        <Card>
          <CardHeader title="Let Claude tidy your questions" sub="Topic labels make the Insights screen sharper; the answer-key check marks keys that look wrong, so they don't count against you." />
          <div className="flex flex-wrap items-center gap-2 p-5 pt-4">
            <Button id="labelbtn" onClick={core.labelAll} disabled={!ai || !waiting || s.busy}>Classify {waiting.toLocaleString()} question(s) by topic</Button>
            <Button id="verifybtn" onClick={core.verifyKeys} disabled={!ai || !toCheck || s.busy}>Check answer keys with Claude</Button>
            {!ai && <Badge>needs a Claude key</Badge>}
            <p id="labelmsg" className="w-full text-sm text-muted-foreground">{s.busy && s.label ? <ShimmeringText text={s.label} /> : s.label}</p>
          </div>
        </Card>
      </Reveal>
    </div>
  );
}
