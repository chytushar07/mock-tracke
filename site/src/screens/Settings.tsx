import * as React from 'react';
import { Card, Button, Select, Badge, Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '@/components/ui';
import { Recordings } from '@/components/Recordings';
import { useCore, useDerived, useKept } from '@/core/react';
import { REPO } from '@/core/core.js';
import { bankRows } from '@/core/derive';
import { cn } from '@/lib/utils';

const input = 'h-9 w-full rounded-lg border border-input bg-card px-3 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30';

export function Settings() {
  const [core, s] = useCore();
  const [open, setOpen] = useKept<string[]>('settings-open', ['recordings']);
  const lapOpen = open.includes('laptops');
  React.useEffect(() => { if (lapOpen) core.checkLaptops(); }, [lapOpen]); // fresh reports each time Laptops is opened // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div id="settings" className="space-y-5">
      <div><h1 className="text-[26px] font-semibold tracking-tight">Settings & help</h1><p className="text-sm text-muted-foreground">Signed in as {s.profile}. Everything here is kept per person.</p></div>
      <Card className="px-5">
        <Accordion type="multiple" value={open} onValueChange={(v: string[]) => setOpen(v)}>
          <AccordionItem value="recordings"><AccordionTrigger>Recordings and Google Drive</AccordionTrigger><AccordionContent><div className="space-y-4"><Recordings /><Diagnostics /></div></AccordionContent></AccordionItem>
          <AccordionItem value="laptops"><AccordionTrigger>Laptops</AccordionTrigger><AccordionContent><Laptops /></AccordionContent></AccordionItem>
          {!core.isSample() && <AccordionItem value="claude"><AccordionTrigger>Claude key</AccordionTrigger><AccordionContent><ClaudeKey /></AccordionContent></AccordionItem>}
          <AccordionItem value="feedback"><AccordionTrigger>Ask for a change</AccordionTrigger><AccordionContent><Feedback /></AccordionContent></AccordionItem>
          <AccordionItem value="log"><AccordionTrigger><span>Activity log <span id="actcount" className="ml-1 text-xs font-normal text-muted-foreground">({core.log().length} lines)</span></span></AccordionTrigger><AccordionContent><Log /></AccordionContent></AccordionItem>
          <AccordionItem value="account"><AccordionTrigger>Account</AccordionTrigger><AccordionContent><div className="flex flex-wrap items-center gap-3"><p className="mr-auto text-muted-foreground">You are signed in as <b className="text-foreground">{s.profile}</b>. Switching asks for the other person's passcode.</p><Button onClick={core.logout}>Switch user</Button></div></AccordionContent></AccordionItem>
        </Accordion>
      </Card>
    </div>
  );
}

function Laptops() {
  const [core, s] = useCore();
  const [copied, setCopied] = React.useState(false);
  return (
    <div id="laptopsbox" className="space-y-3">
      <p className="text-muted-foreground">Each laptop with Mock Tracker reports to Google Drive every 5 minutes: what it is doing, what is waiting to upload, its folder and its recent log.</p>
      <div className="flex gap-2"><Button id="pulsego" onClick={core.checkLaptops} disabled={s.pulsesBusy}>{s.pulsesBusy ? 'Checking…' : 'Check laptops'}</Button>
        {s.pulses?.length > 0 && <Button id="pulsecopy" variant="ghost" onClick={async () => { try { await navigator.clipboard.writeText(JSON.stringify(s.pulses, null, 1)); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* blocked */ } }}>{copied ? 'Copied ✓' : 'Copy full report'}</Button>}</div>
      <div id="laptops" className="grid gap-3">
        {s.pulsesError && <p className="bad text-wrong">{s.pulsesError}</p>}
        {s.pulses && !s.pulses.length && !s.pulsesError && <p className="text-muted-foreground">No laptop has reported for {s.profile} yet. It starts once the extension is v0.6.6 or later with Drive backup switched on.</p>}
        {(s.pulses || []).map((p: any) => {
          const d = p.data || {}; const stale = Date.now() - Date.parse(d.at) > 20 * 60000; const f = d.folder;
          const openNow = (d.open || []).filter((o: any) => o.status === 'recording');
          return (
            <div key={p.device} className="lap rounded-xl border bg-background/60 p-4">
              <div className="flex flex-wrap items-center gap-2"><b className="font-semibold">{d.browser || 'Laptop'} · {p.device.slice(0, 8)}</b><Badge tone={stale ? 'warn' : 'right'}>{stale ? 'quiet' : 'online'}</Badge><Badge>v{d.version}</Badge><Badge>{d.paused ? 'Paused' : 'On'}</Badge></div>
              <p className={cn('mt-1.5', stale ? 'bad text-wrong' : 'text-muted-foreground')}>Last seen {core.ago(d.at)}{stale ? ' (laptop off, offline, or Chrome closed)' : ''}</p>
              <p className="text-muted-foreground">{openNow.length ? `Recording now: ${openNow.map((o: any) => o.section || 'section').join(', ')}` : 'No section open'}</p>
              <p className={d.outbox?.waiting ? 'bad text-wrong' : 'text-muted-foreground'}>{d.outbox?.waiting ? `${d.outbox.waiting} file(s) waiting for Google Drive since ${core.ago(d.outbox.oldest)}${d.drive?.error ? ` · last error: ${d.drive.error}` : ''}` : 'Everything sent to Google Drive'}</p>
              {f?.files ? <p className="text-muted-foreground">Folder {f.root}: {f.files} file(s), {(f.bytes / 1e6).toFixed(1)} MB{f.failed?.length || f.missing?.length ? <span className="bad text-wrong"> · {f.failed?.length || 0} failed, {f.missing?.length || 0} missing</span> : null}</p> : null}
              {f?.files ? <details className="mt-2"><summary className="cursor-pointer text-xs text-muted-foreground">Show the folder's files</summary><pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-muted p-3 text-[11px] whitespace-pre-wrap">{[...(f.failed || []).map((x: any) => `FAILED  ${x.path} (${x.error || x.state})`), ...(f.missing || []).map((x: any) => `MISSING ${x.path}`), ...(f.recent || []).map((x: any) => `${(x.at || '').slice(0, 16).replace('T', ' ')}  ${String(Math.round(x.size / 1024)).padStart(5)} KB  ${x.path}`)].join('\n')}</pre></details> : null}
              {(d.log || []).filter((e: any) => e.level !== 'info').slice(-5).reverse().map((e: any, i: number) => <p key={i} className="bad mt-1 text-xs text-wrong">{new Date(e.at).toLocaleString()} · {e.msg}</p>)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ClaudeKey() {
  const [core, s] = useCore();
  const [key, setKey] = React.useState(core.apiKey());
  const [model, setModel] = React.useState(core.modelName());
  return (
    <div id="aibox" className="space-y-3">
      <p className="text-muted-foreground">For topic labels and coach reports. Paste an Anthropic API key (console.anthropic.com); it stays in this browser. Not needed on claude.ai.</p>
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr_auto_auto] sm:items-end">
        <label className="grid gap-1 text-xs text-muted-foreground">API key<input id="keyin" type="password" autoComplete="off" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} className={input} /></label>
        <label className="grid gap-1 text-xs text-muted-foreground">Model<input id="modelin" autoComplete="off" value={model} onChange={(e) => setModel(e.target.value)} className={input} /></label>
        <Button id="keysave" variant="primary" onClick={() => core.saveKey(key, model)}>Save</Button>
        <Button id="keyforget" variant="ghost" onClick={() => { setKey(''); core.forgetKey(); }}>Forget key</Button>
      </div>
      <p id="keymsg" aria-live="polite" className="text-muted-foreground">{s.keyMsg}</p>
    </div>
  );
}

function Diagnostics() {
  const [core] = useCore(); const [msg, setMsg] = React.useState('');
  const list = core.diagnostics();
  if (!list.length) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Pages the extension could not read</h3>
      {list.map((d: any) => (
        <div key={d.at + d.host} className="diag flex flex-wrap items-center gap-2 rounded-xl border p-3 text-xs">
          <span className="min-w-48 flex-1">{new Date(d.at).toLocaleString()} · {d.host} · {d.reason}</span>
          <Button size="sm" onClick={async () => { let copied = false; try { await navigator.clipboard.writeText(JSON.stringify(d).slice(0, 60000)); copied = true; } catch { /* blocked */ } window.open(`https://github.com/${REPO}/issues/new?labels=diagnostic&title=${encodeURIComponent(`[site] ${d.host}: ${d.reason}`.slice(0, 120))}&body=${encodeURIComponent(`Page outline from Mock Tracker (no question text). ${copied ? 'Paste it below with Ctrl+V:' : 'Paste the outline below:'}\n\n`)}`, '_blank', 'noopener'); setMsg(copied ? 'Outline copied. Paste it on the GitHub page and press "Submit new issue".' : 'Copy failed: use Copy outline, then paste it on GitHub.'); }}>Report on GitHub</Button>
          <Button size="sm" variant="ghost" onClick={async () => { try { await navigator.clipboard.writeText(JSON.stringify(d).slice(0, 60000)); setMsg('Copied.'); } catch { setMsg('Your browser blocked copying here.'); } }}>Copy outline</Button>
        </div>
      ))}
      <p id="healthmsg" className="text-xs text-muted-foreground" aria-live="polite">{msg}</p>
    </div>
  );
}

function Feedback() {
  const [core] = useCore();
  const n = useDerived((H) => ({ s: H.sessions().length, q: bankRows(H, core).length }));
  const [text, setText] = React.useState(''); const [kind, setKind] = React.useState('feature');
  const [files, setFiles] = React.useState<File[]>([]); const [msg, setMsg] = React.useState('');
  const [rec, setRec] = React.useState<MediaRecorder | null>(null); const [dl, setDl] = React.useState<{ url: string; name: string } | null>(null);
  const canRecord = !!navigator.mediaDevices?.getDisplayMedia && window === window.top;
  const record = async () => {
    if (rec) { rec.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false }); const chunks: Blob[] = [];
      const r = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm' });
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => { stream.getTracks().forEach((t) => t.stop()); const f = new File(chunks, `mock-tracker-recording-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.webm`, { type: 'video/webm' }); setFiles((x) => [...x, f]); setDl({ url: URL.createObjectURL(f), name: f.name }); setRec(null); setMsg('Recording ready. Save it, then attach it on GitHub (it can’t be attached automatically).'); };
      stream.getVideoTracks()[0].addEventListener('ended', () => r.state === 'recording' && r.stop());
      r.start(1000); setRec(r);
    } catch { setMsg('Screen recording was cancelled or is not allowed here.'); }
  };
  const send = async () => {
    if (!text.trim()) { setMsg('Write what you want first.'); return; }
    const body = text.trim() + (files.length ? `\n\nFiles to attach (drag them into this box):\n${files.map((f) => `- ${f.name}`).join('\n')}` : '') + `\n\n---\nSent from the Mock Tracker website · ${n.s} sections, ${n.q} questions loaded · ${navigator.userAgent.match(/(Chrome|Edg)\/[\d.]+/)?.[0] || ''}`;
    try { await navigator.clipboard.writeText(body); } catch { /* not allowed */ }
    window.open(`https://github.com/${REPO}/issues/new?labels=${kind === 'bug' ? 'bug' : 'feature'}&title=${encodeURIComponent((kind === 'bug' ? '[bug] ' : '[feature] ') + text.trim().split('\n')[0].slice(0, 90))}&body=${encodeURIComponent(body.slice(0, 6000))}`, '_blank', 'noopener');
    setMsg(files.length ? 'GitHub opened with your message filled in. Drag the files listed into the box, then press "Submit new issue".' : 'GitHub opened with your message filled in. Press "Submit new issue".');
  };
  return (
    <div id="fb" className="space-y-3">
      <p className="text-muted-foreground">Describe what you want or what went wrong; add a recording or files if they help.</p>
      <textarea id="fb-text" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. On TIME mocks the section name is missing. Here is a recording of the page." className="min-h-28 w-full rounded-xl border border-input bg-card p-3 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30" />
      {files.length > 0 && <ul id="fb-files" className="text-xs text-muted-foreground">{files.map((f) => <li key={f.name}>{f.name} ({Math.round(f.size / 1024)} KB)</li>)}</ul>}
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-44"><Select label="Kind" value={kind} onValueChange={setKind} options={[{ value: 'feature', label: 'Feature or change' }, { value: 'bug', label: 'Something is wrong' }]} /></div>
        {canRecord && <Button id="fb-rec" onClick={record}>{rec ? 'Stop recording' : 'Record my screen'}</Button>}
        {dl && <Button asChild variant="ghost"><a id="fb-dl" href={dl.url} download={dl.name}>Save recording</a></Button>}
        <label className="inline-flex h-9 cursor-pointer items-center rounded-lg border bg-card px-3.5 text-sm font-medium shadow-xs hover:bg-accent">Attach files<input id="fb-attach" type="file" multiple className="sr-only" onChange={(e) => { setFiles((x) => [...x, ...(e.target.files || [])]); e.target.value = ''; }} /></label>
        <Button id="fb-send" variant="primary" onClick={send}>Send to GitHub</Button>
      </div>
      <p id="fb-msg" aria-live="polite" className="text-muted-foreground">{msg}</p>
    </div>
  );
}

function Log() {
  const [core, s] = useCore(); const [copied, setCopied] = React.useState(false);
  const log: string[] = core.log(); const pre = React.useRef<HTMLPreElement>(null);
  React.useEffect(() => { if (pre.current) pre.current.scrollTop = pre.current.scrollHeight; }, [s.v]);
  const errs = log.filter((l) => / (ERROR|WARN) /.test(l.slice(24, 31))).length;
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground">What syncing and Drive did, with any errors{errs ? ` (${errs} problem(s))` : ''}. If something isn't working, copy it and send it to Claude.</p>
      <div className="flex flex-wrap gap-2">
        <Button id="logcopy" onClick={async () => { try { await navigator.clipboard.writeText(log.join('\n')); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* blocked */ } }}>{copied ? 'Copied ✓' : 'Copy log'}</Button>
        <Button id="logsave" variant="ghost" onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([log.join('\r\n')], { type: 'text/plain' })); a.download = `mocktracker-log-${s.profile}-${new Date().toISOString().slice(0, 10)}.txt`; a.click(); }}>Download log</Button>
        <Button id="logclear" variant="ghost" onClick={core.clearLog}>Clear</Button>
      </div>
      <pre id="actlog" ref={pre} className="max-h-80 overflow-auto rounded-xl bg-muted p-3 text-[11px] leading-relaxed whitespace-pre-wrap">{log.slice(-400).join('\n')}</pre>
    </div>
  );
}
