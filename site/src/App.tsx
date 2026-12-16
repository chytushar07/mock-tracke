import * as React from 'react';
import { House, Layers, BookOpen, ChartColumnIncreasing, Sparkles, Settings as Cog, Sun, Moon, type LucideIcon } from 'lucide-react';
import { Icon as AIcon } from '@/components/Icon';
import { BottomNavigation, BottomNavigationHighlight, BottomNavigationHighlightItem, BottomNavigationItem, BottomNavigationLabel } from '@animate-ui/react/primitives/bottom-navigation';
import { ShimmeringText } from '@animate-ui/react/primitives/texts/shimmering';
import { TransitionPanel } from '@/components/motion-primitives/transition-panel';
import { ProgressiveBlur } from '@/components/motion-primitives/progressive-blur';
import { TooltipProvider, Tip } from '@/components/ui';
import { CatMark } from '@/components/Cat';
import { Celebration, useCelebration } from '@/components/Celebration';
import { useCore, useDerived, useScreen, useTheme, SCREENS, type Screen } from '@/core/react';
import { computeStreak } from '@/core/derive';
import { Today } from '@/screens/Today';
// other screens load the first time they are opened (Today is what opens first)
const Sessions = React.lazy(() => import('@/screens/Sessions').then((m) => ({ default: m.Sessions })));
const Questions = React.lazy(() => import('@/screens/Questions').then((m) => ({ default: m.Questions })));
const Insights = React.lazy(() => import('@/screens/Insights').then((m) => ({ default: m.Insights })));
const Coach = React.lazy(() => import('@/screens/Coach').then((m) => ({ default: m.Coach })));
const Settings = React.lazy(() => import('@/screens/Settings').then((m) => ({ default: m.Settings })));
const Wait = ({ children }: { children: React.ReactNode }) => <React.Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-muted/60" />}>{children}</React.Suspense>;

const NAV: { value: Screen; label: string; Icon: LucideIcon }[] = [
  { value: 'today', label: 'Today', Icon: House },
  { value: 'sessions', label: 'Sessions', Icon: Layers },
  { value: 'questions', label: 'Questions', Icon: BookOpen },
  { value: 'insights', label: 'Insights', Icon: ChartColumnIncreasing },
  { value: 'coach', label: 'Coach', Icon: Sparkles },
  { value: 'settings', label: 'Settings', Icon: Cog },
];
const PANEL = { enter: { opacity: 0, y: 12, filter: 'blur(5px)' }, center: { opacity: 1, y: 0, filter: 'blur(0px)' }, exit: { opacity: 0, y: -8, filter: 'blur(5px)' } };

export function App() {
  const [core, state] = useCore();
  const [screen, go] = useScreen();
  const [theme, toggleTheme] = useTheme();
  const streak = useDerived((H) => computeStreak(H.sessions()));
  const [cheer, closeCheer] = useCelebration(state.profile, streak, state.loaded);
  const working = state.progress || /…$/.test(state.sync) || state.busy;
  const status = state.progress || state.busy ? (state.prog || state.label || state.sync) : state.sync;
  const index = SCREENS.indexOf(screen);
  return (
    <TooltipProvider>
      <div className="min-h-dvh pb-36">
        <header className="sticky top-0 z-40 border-b border-transparent bg-background/75 backdrop-blur-xl supports-[backdrop-filter]:bg-background/60">
          <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:px-6">
            <a href="#today" onClick={(e) => { e.preventDefault(); go('today'); }} className="flex items-center gap-2 font-semibold tracking-tight">
              <span className="grid size-7 place-items-center rounded-lg bg-foreground text-background"><CatMark className="size-5" /></span>
              <span className="hidden sm:inline">Mock Tracker</span>
            </a>
            <div id="syncstatus" className="ml-1 min-w-0 flex-1 truncate text-xs text-muted-foreground" aria-live="polite">
              {working && status ? <ShimmeringText text={status} className="text-xs" /> : status}
            </div>
            <Tip content={theme === 'dark' ? 'Light mode' : 'Dark mode'}>
              <button type="button" onClick={toggleTheme} aria-label="Switch light or dark" className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
                <AIcon icon={theme === 'dark' ? Sun : Moon} size={17} animateOnHover />
              </button>
            </Tip>
            <div id="whoami" className="flex items-center gap-2 rounded-full border bg-card py-0.5 pr-1 pl-0.5 text-sm shadow-xs">
              <span className="grid size-6 place-items-center rounded-full bg-brand-soft text-[11px] font-semibold text-brand">{state.profile[0]}</span>
              <b className="font-medium">{state.profile}</b>
              <button type="button" onClick={core.logout} className="rounded-full px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">Switch</button>
            </div>
          </div>
          {state.progress && <div className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-transparent"><div className="h-full bg-brand transition-[width] duration-300" style={{ width: state.progress.indeterminate ? '35%' : `${(100 * state.progress.value) / state.progress.max}%`, animation: state.progress.indeterminate ? 'mt-indet 1.2s ease-in-out infinite' : undefined }} /></div>}
        </header>

        <main className="mx-auto max-w-6xl px-4 pt-5 sm:px-6 sm:pt-8">
          <TransitionPanel activeIndex={index} variants={PANEL} transition={{ duration: 0.3, ease: [0.215, 0.61, 0.355, 1] }}>
            {[<Today key="t" go={go} streak={streak} />, <Wait key="s"><Sessions go={go} /></Wait>, <Wait key="q"><Questions /></Wait>, <Wait key="i"><Insights /></Wait>, <Wait key="c"><Coach go={go} /></Wait>, <Wait key="g"><Settings /></Wait>]}
          </TransitionPanel>
        </main>

        <ProgressiveBlur className="pointer-events-none fixed inset-x-0 bottom-0 z-30 h-28" direction="bottom" blurIntensity={0.6} />
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 h-28 bg-gradient-to-t from-background via-background/60 to-transparent" />
        <nav className="pointer-events-none fixed inset-x-0 bottom-[max(14px,env(safe-area-inset-bottom))] z-40 flex justify-center px-3" aria-label="Screens">
          <BottomNavigation value={screen} onValueChange={(v: string) => go(v as Screen)} scrollBehavior="none" aria-label="Main" className="pointer-events-auto">
            <BottomNavigationHighlight className="absolute inset-x-0 inset-y-1 z-0 rounded-full bg-muted">
              <ul className="flex items-center rounded-full bg-background/80 px-1 shadow-[0_8px_30px_rgba(0,0,0,0.12)] ring-1 ring-border backdrop-blur-xl">
                {NAV.map(({ value, label, Icon }) => (
                  <li key={value}>
                    <BottomNavigationHighlightItem value={value}>
                      <BottomNavigationItem value={value} asChild>
                        <button type="button" aria-label={label} data-nav={value} aria-current={screen === value ? 'page' : undefined}
                          className="relative z-10 flex h-[3.6rem] w-[3.6rem] flex-col items-center justify-center overflow-hidden rounded-full pt-[3px] text-muted-foreground outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[active]:text-foreground aria-[current=page]:text-foreground sm:w-[4.6rem]">
                          <AIcon icon={Icon} animate={screen === value} size={20} className="shrink-0" />
                          <BottomNavigationLabel className="pt-1 text-[10.5px] leading-3 font-medium sm:text-[11px]">{label}</BottomNavigationLabel>
                        </button>
                      </BottomNavigationItem>
                    </BottomNavigationHighlightItem>
                  </li>
                ))}
              </ul>
            </BottomNavigationHighlight>
          </BottomNavigation>
        </nav>
      </div>
      <Celebration name={state.profile} cheer={cheer} onClose={closeCheer} />
    </TooltipProvider>
  );
}
