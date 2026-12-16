import * as React from 'react';
import { motion, useAnimate } from 'motion/react';
import { PROFILES, checkPasscode } from '../../../web/profiles.js';
import { AnimatedBackground } from '@/components/motion-primitives/animated-background';
import { GlowEffect } from '@/components/motion-primitives/glow-effect';
import { TextEffect } from '@/components/motion-primitives/text-effect';
import { Button, Passcode } from '@/components/ui';
import { Cat } from '@/components/Cat';
import { Sun, Moon } from 'lucide-react';
import { useTheme } from '@/core/react';

/** "Who's studying?": each person's history, folder and Drive space stay apart. Passcodes prevent mix-ups (not security). */
export function SignIn({ onDone }: { onDone: (name: string) => void }) {
  const [name, setName] = React.useState<string | null>(null);
  const [code, setCode] = React.useState('');
  const [err, setErr] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [scope, animate] = useAnimate();
  const [theme, toggleTheme] = useTheme();
  const submit = async (c = code) => {
    if (!name) { setErr('Choose your name first.'); return; }
    setBusy(true);
    if (await checkPasscode(name, c)) { onDone(name); return; }
    setBusy(false); setErr(`That passcode is not right for ${name}.`); setCode('');
    animate(scope.current, { x: [0, -6, 6, -4, 4, -2, 0] }, { duration: 0.4, ease: [0.77, 0, 0.175, 1] });
  };
  return (
    <div id="who" className="relative grid min-h-dvh place-items-center overflow-hidden bg-background px-4 py-10">
      <button type="button" onClick={toggleTheme} aria-label="Switch light or dark" className="absolute top-4 right-4 z-10 grid size-9 place-items-center rounded-full border bg-card text-muted-foreground shadow-xs transition-colors hover:text-foreground">{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button>
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_50%_0%,color-mix(in_oklch,var(--brand)_14%,transparent),transparent)]" />
      <motion.div initial={{ opacity: 0, y: 16, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ type: 'spring', stiffness: 150, damping: 25 }} className="relative w-full max-w-sm">
        <Cat className="relative z-10 mx-auto -mb-6 h-32 w-36" hearts={false} title="A cat waving hello" />
        <div className="relative">
          <div className="pointer-events-none absolute -inset-1 opacity-60"><GlowEffect colors={['#ff9db4', '#c4b5fd', '#ffd166', '#7dd3fc']} mode="rotate" blur="medium" duration={10} /></div>
          <form id="who-form" ref={scope} autoComplete="off" onSubmit={(e) => { e.preventDefault(); submit(); }} className="relative grid gap-5 rounded-2xl border bg-card p-6 pt-9 shadow-xl">
            <div className="text-center">
              <TextEffect as="h1" per="word" preset="fade-in-blur" className="text-2xl font-semibold tracking-tight">Who's studying?</TextEffect>
              <p className="mt-1 text-sm text-muted-foreground">Pick your name and type your passcode.</p>
            </div>
            <div id="who-names" className="relative flex rounded-xl bg-muted p-1">
              <AnimatedBackground defaultValue={name ?? undefined} className="rounded-lg bg-background shadow-sm dark:bg-input/40" transition={{ type: 'spring', stiffness: 300, damping: 30 }} onValueChange={(v) => { if (v) { setName(v); setErr(''); requestAnimationFrame(() => document.getElementById('who-code')?.focus()); } }}>
                {PROFILES.map((p: { name: string }) => (
                  <button key={p.name} data-id={p.name} type="button" className={`who-name relative z-10 flex-1 justify-center rounded-lg py-2 text-sm font-medium transition-colors ${name === p.name ? 'on text-foreground' : 'text-muted-foreground'}`}>{p.name}</button>
                ))}
              </AnimatedBackground>
            </div>
            <Passcode id="who-code" value={code} onChange={(v) => { setCode(v); setErr(''); }} onComplete={(v) => name && submit(v)} invalid={!!err && !!code} />
            <Button type="submit" variant="primary" size="lg" disabled={busy}>Open my dashboard</Button>
            <p id="who-err" aria-live="polite" className="-mt-2 min-h-5 text-center text-sm text-wrong">{err}</p>
          </form>
        </div>
      </motion.div>
    </div>
  );
}
