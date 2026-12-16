import * as React from 'react';

export type Core = any;
const Ctx = React.createContext<Core>(null);
export const CoreProvider = ({ core, children }: { core: Core; children: React.ReactNode }) => <Ctx.Provider value={core}>{children}</Ctx.Provider>;

/** The core and its current state; the component re-renders when anything changes. */
export function useCore(): [Core, any] {
  const core = React.useContext(Ctx);
  const state = React.useSyncExternalStore(core.subscribe, core.getSnapshot);
  return [core, state];
}
/** A value worked out from the history, recomputed only when the history changes. */
export function useDerived<T>(fn: (H: any) => T, extra: unknown[] = []): T {
  const [core, state] = useCore();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return React.useMemo(() => fn(core.H), [state.dataV, ...extra]);
}

/** Which screen is shown, kept in the address (#today, #sessions …) so a link or reload opens the same one. */
export const SCREENS = ['today', 'sessions', 'questions', 'insights', 'coach', 'settings'] as const;
export type Screen = (typeof SCREENS)[number];
const fromHash = (): Screen => { const h = location.hash.replace(/^#\/?/, '').split(/[?&]/)[0] as Screen; return SCREENS.includes(h) ? h : 'today'; };
export function useScreen(): [Screen, (s: Screen) => void] {
  const [s, setS] = React.useState<Screen>(fromHash);
  React.useEffect(() => { const on = () => setS(fromHash()); addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
  const go = React.useCallback((n: Screen) => { if (location.hash !== '#' + n) history.pushState(null, '', '#' + n); setS(n); window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior }); }, []);
  return [s, go];
}

export function useMedia(q: string) {
  const [m, setM] = React.useState(() => matchMedia(q).matches);
  React.useEffect(() => { const mq = matchMedia(q); const on = () => setM(mq.matches); mq.addEventListener('change', on); return () => mq.removeEventListener('change', on); }, [q]);
  return m;
}
export const useReducedMotion = () => useMedia('(prefers-reduced-motion: reduce)');

/** Fires once when the element comes near the screen (pictures load from Drive only then). */
export function useNearScreen<T extends Element>(onNear: () => void) {
  const ref = React.useRef<T>(null);
  React.useEffect(() => {
    const el = ref.current; if (!el) return;
    if (typeof IntersectionObserver !== 'function') { onNear(); return; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); onNear(); } }, { rootMargin: '600px' });
    io.observe(el); return () => io.disconnect();
  }, [onNear]);
  return ref;
}

export const STATE_TONE: Record<string, 'right' | 'wrong' | 'warn' | 'muted' | 'brand'> = { right: 'right', wrong: 'wrong', pending: 'muted', skip: 'muted', skipped: 'muted', disputed: 'warn' };
export const STATE_BAR: Record<string, string> = { right: 'bg-good', wrong: 'bg-wrong', pending: 'bg-muted-foreground/40', skip: 'bg-border', skipped: 'bg-border', disputed: 'bg-warn' };

/** useState that survives switching screens (screens unmount when you leave them). */
const kept = new Map<string, unknown>();
export function useKept<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void] {
  const [v, setV] = React.useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : initial));
  const set = React.useCallback((n: T | ((p: T) => T)) => setV((p) => { const x = typeof n === 'function' ? (n as (p: T) => T)(p) : n; kept.set(key, x); return x; }), [key]);
  return [v, set];
}

/** Light, dark or the system's choice; remembered in this browser. */
export function useTheme(): ['light' | 'dark', () => void] {
  const sys = useMedia('(prefers-color-scheme: dark)');
  const [pref, setPref] = React.useState<string>(() => { try { return localStorage.getItem('mt-theme') || ''; } catch { return ''; } });
  const theme = (pref || (sys ? 'dark' : 'light')) as 'light' | 'dark';
  React.useLayoutEffect(() => { document.documentElement.dataset.theme = theme; document.documentElement.style.colorScheme = theme; }, [theme]);
  const toggle = () => { const n = theme === 'dark' ? 'light' : 'dark'; try { localStorage.setItem('mt-theme', n); } catch { /* ignore */ } setPref(n); };
  return [theme, toggle];
}
/** Sets a kept value from outside a screen (e.g. "open Settings at Laptops"). */
export const keep = (key: string, value: unknown) => { kept.set(key, value); };
