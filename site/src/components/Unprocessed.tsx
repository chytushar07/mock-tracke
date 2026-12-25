import * as React from 'react';
import { Sparkles, Copy, Check } from 'lucide-react';
import { Card, CardHeader, Badge, Button } from '@/components/ui';
import { useCore } from '@/core/react';

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const mins = (a: string, b: string) => { const m = Math.round((Date.parse(b) - Date.parse(a)) / 60000); return Number.isFinite(m) && m > 0 ? `${m >= 60 ? `${Math.floor(m / 60)}h ` : ''}${m % 60} min` : ''; };

/** Record-everything recordings waiting for Claude (SPEC §15): the extension kept every screen of a test it didn't know. */
export function UnprocessedCard() {
  const [core, state] = useCore();
  const list: any[] = state.raw || [];
  const [open, setOpen] = React.useState<string | null>(null);
  const [paste, setPaste] = React.useState('');
  const [copied, setCopied] = React.useState(false);
  if (!list.length && !state.rawNote) return null;
  const ai = core.aiReady();
  return (
    <Card id="rawband">
      <CardHeader title="Recordings to work out"
        sub="Tests Mock Tracker didn't know yet. It kept every screen and click; Claude reads them and turns them into questions with your answers and times." />
      <ul className="divide-y px-5">
        {list.map((r) => (
          <li key={r.rid} className="py-3" data-raw={r.rid}>
            <div className="flex flex-wrap items-center gap-2">
              <div className="mr-auto min-w-0">
                <p className="text-sm font-medium">{r.host}</p>
                <p className="text-xs text-muted-foreground">{when(r.startUtc)}{mins(r.startUtc, r.endUtc) ? ` · ${mins(r.startUtc, r.endUtc)}` : ''} · {r.screens} screens · {r.clicks} clicks</p>
              </div>
              {state.rawBusy === r.rid ? <Badge tone="brand">Working…</Badge> : <>
                {ai && <Button size="sm" variant="primary" className="raw-go" disabled={!!state.rawBusy} onClick={() => core.processRaw(r.rid)}><Sparkles className="size-4" />Work it out</Button>}
                <Button size="sm" className="raw-manual" onClick={() => { setOpen(open === r.rid ? null : r.rid); setPaste(''); }}>{ai ? 'Use claude.ai instead' : 'Work it out with claude.ai'}</Button>
              </>}
            </div>
            {open === r.rid && (
              <div className="mt-3 space-y-2 rounded-xl border bg-background/60 p-3 text-sm">
                <p className="text-muted-foreground">1. Copy the prompt and paste it into a new chat on claude.ai. 2. Paste Claude's whole answer below and save.</p>
                <Button size="sm" className="raw-copy" onClick={async () => { try { await navigator.clipboard.writeText(core.rawPromptFor(r.rid)); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* blocked */ } }}>
                  {copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? 'Copied' : 'Copy prompt'}
                </Button>
                <textarea className="raw-paste h-28 w-full rounded-lg border border-input bg-card p-2 font-mono text-xs" placeholder="Paste Claude's answer here" value={paste} onChange={(e) => setPaste(e.target.value)} />
                <Button size="sm" variant="primary" className="raw-save" disabled={!paste.trim() || !!state.rawBusy} onClick={async () => { const x = await core.processRaw(r.rid, paste); if (x.ok) setOpen(null); }}>Save the questions</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {state.rawNote && <p id="rawnote" className="border-t px-5 py-3 text-sm text-muted-foreground">{state.rawNote}</p>}
    </Card>
  );
}
