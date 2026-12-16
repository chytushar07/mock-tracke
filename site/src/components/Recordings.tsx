import * as React from 'react';
import { FolderOpen, RefreshCw, Upload } from 'lucide-react';
import { Icon } from '@/components/Icon';
import { AnimatePresence, motion } from 'motion/react';
import { ShimmeringText } from '@animate-ui/react/primitives/texts/shimmering';
import { Button, Card, Progress } from '@/components/ui';
import { useCore } from '@/core/react';
import { cn } from '@/lib/utils';

/** Where recordings come from: the MockTracker folder (synced every few minutes), Google Drive, or images dropped in. */
export function Recordings({ compact = false }: { compact?: boolean }) {
  const [core, s] = useCore();
  const [over, setOver] = React.useState(false);
  const [hand, setHand] = React.useState(!s.folder.supported);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = [...(e.target.files || [])]; e.target.value = ''; if (f.length) core.ingestFiles(f); };
  const working = !!s.progress || /…$/.test(s.sync);
  return (
    <Card id="recband" className="p-5">
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold tracking-tight">Your recordings</h2>
          <div className="mt-1 space-y-0.5 text-sm text-muted-foreground" aria-live="polite">
            {s.folder.has && <p>Folder <span className="font-medium text-foreground">{s.folder.name}</span> · synced every few minutes while this tab is open.</p>}
            <p id="syncmsg" className="empty:hidden">{working && s.sync ? <ShimmeringText text={s.sync} /> : s.sync}</p>
            <p id="progmsg" className="empty:hidden">{s.prog}</p>
            {s.label && <p>{s.label}</p>}
            <p id="storemsg" data-info={s.storeInfo} className="text-wrong empty:hidden">{s.store}</p>
            {!compact && s.storeInfo && <p className="text-xs">{s.storeInfo}</p>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {s.folder.supported && !s.folder.has && <Button id="remember" variant="primary" onClick={core.chooseFolder}><Icon icon={FolderOpen} animateOnHover size={16} />Choose my MockTracker folder</Button>}
          {s.folder.has && <Button id="syncnow" onClick={core.syncNow}><Icon icon={RefreshCw} animateOnHover size={16} />Sync now</Button>}
          {s.folder.has && <Button id="syncchange" variant="ghost" onClick={core.changeFolder}>Change folder</Button>}
          {s.drive.folderUrl && <Button asChild variant="ghost"><a id="drivelink" href={s.drive.folderUrl} target="_blank" rel="noopener">Open in Google Drive</a></Button>}
          {s.drive.needConnect && !s.drive.connected && <Button id="driveconnect" variant="primary" onClick={core.driveConnect}>Connect Google Drive</Button>}
        </div>
      </div>
      <input id="folder" type="file" className="sr-only" tabIndex={-1} {...({ webkitdirectory: '' } as any)} multiple onChange={pick} />
      <input id="files" type="file" className="sr-only" tabIndex={-1} accept="image/png" multiple onChange={pick} />
      {s.progress && <Progress className="mt-4" value={s.progress.indeterminate ? null : (100 * s.progress.value) / s.progress.max} />}
      <button type="button" onClick={() => setHand((h) => !h)} className="mt-4 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">{hand ? 'Hide' : 'Add images by hand'}</button>
      <AnimatePresence initial={false}>
        {hand && (
          <motion.div initial={{ height: 0, opacity: 0, filter: 'blur(2px)' }} animate={{ height: 'auto', opacity: 1, filter: 'blur(0px)' }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.35, ease: [0.215, 0.61, 0.355, 1] }} className="overflow-hidden">
            <div id="drop"
              onDragEnter={(e) => { e.preventDefault(); setOver(true); }} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
              onDrop={async (e) => { e.preventDefault(); setOver(false); core.ingestFiles(await core.filesFromDrop(e.dataTransfer)); }}
              className={cn('mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-dashed p-4 text-sm transition-colors', over ? 'border-brand bg-brand-soft' : 'bg-muted/40')}>
              <Icon icon={Upload} size={18} animate={over} className="text-muted-foreground" />
              <span className="mr-auto text-muted-foreground">Drop a folder or images here, or</span>
              <label htmlFor="folder" className="inline-flex h-8 cursor-pointer items-center rounded-md border bg-card px-3 text-xs font-medium shadow-xs hover:bg-accent">Choose folder</label>
              <label htmlFor="files" className="inline-flex h-8 cursor-pointer items-center rounded-md border bg-card px-3 text-xs font-medium shadow-xs hover:bg-accent">Choose images</label>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </Card>
  );
}

/** Red: the folder has files Mock Tracker did not make, so syncing stopped. Amber: a laptop needs attention. */
export function Alerts({ onLaptops }: { onLaptops: () => void }) {
  const [core, s] = useCore();
  return (
    <AnimatePresence>
      {s.strangers.length > 0 && (
        <motion.div key="strangers" id="strangers" role="alert" initial={{ opacity: 0, y: -8, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -8 }} className="rounded-2xl border border-wrong/30 bg-wrong/8 p-4 text-sm">
          <b className="block text-base text-wrong">Sync stopped: files Mock Tracker did not make</b>
          <p className="mt-1 text-muted-foreground">These files in your folder don't follow Mock Tracker's naming, so nothing was synced. Rename them, move them out of the folder, or skip them.</p>
          <ul id="strangerlist" className="mt-2 max-h-40 overflow-auto font-mono text-xs">{s.strangers.slice(0, 50).map((p: string) => <li key={p}>{p}</li>)}{s.strangers.length > 50 && <li>…and {s.strangers.length - 50} more</li>}</ul>
          <Button id="strangerskip" variant="danger" size="sm" className="mt-3" onClick={core.skipStrangers}>Skip these files and sync the rest</Button>
        </motion.div>
      )}
      {s.laptopWarnings.length > 0 && (
        <motion.div key="lap" id="lapwarn" role="status" initial={{ opacity: 0, y: -8, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0 }} className="rounded-2xl border border-warn/40 bg-warn/10 p-4 text-sm">
          <b>Something needs attention on a laptop</b>
          <ul id="lapwarnlist" className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">{s.laptopWarnings.map((p: string) => <li key={p}>{p}</li>)}</ul>
          <Button id="lapwarnopen" size="sm" className="mt-3" onClick={onLaptops}>Open Laptops</Button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
