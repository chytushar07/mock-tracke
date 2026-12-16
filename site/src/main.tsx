import * as React from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { currentProfile } from '../../web/profiles.js';
import { createCore } from '@/core/core.js';
import { CoreProvider } from '@/core/react';
import { App } from './App';
import { SignIn } from '@/screens/SignIn';

function Root() {
  const [profile, setProfile] = React.useState<string | null>(() => currentProfile());
  const core = React.useMemo(() => (profile ? createCore(profile) : null), [profile]);
  React.useEffect(() => { core?.start(); }, [core]);
  if (!core) return <SignIn onDone={setProfile} />;
  return <CoreProvider core={core}><App /></CoreProvider>;
}
// the theme before the first paint, so dark mode never flashes white
{ let t = ''; try { t = localStorage.getItem('mt-theme') || ''; } catch { /* storage off */ } document.documentElement.dataset.theme = t === 'dark' || t === 'light' ? t : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; }
createRoot(document.getElementById('root')!).render(<Root />);
