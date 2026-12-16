import { ShimmeringText } from '@animate-ui/react/primitives/texts/shimmering';
import { Card } from '@/components/ui';
import { Cat } from './Cat';
import { useCore } from '@/core/react';

/** The cat on screens with nothing to show yet, and while the history is still loading. */
export function EmptyState({ title, text, id }: { title: string; text: string; id?: string }) {
  const [, s] = useCore();
  const loading = !s.loaded;
  return (
    <Card id={id} className="flex flex-col items-center overflow-hidden px-6 py-10 text-center">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-brand-soft/70 to-transparent" />
      <Cat className="relative h-28 w-32" hearts={false} waving={!loading} title={loading ? 'A cat waiting while your history loads' : 'A cat waiting for your practice'} />
      <h2 className="relative mt-3 text-base font-semibold tracking-tight">{loading ? 'Getting your history…' : title}</h2>
      <p className="relative mt-1 max-w-md text-sm text-muted-foreground">{loading ? <ShimmeringText text={s.sync || 'Reading your recordings'} /> : text}</p>
    </Card>
  );
}
