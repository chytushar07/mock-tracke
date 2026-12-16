// An original, cute cat (drawn for Mock Tracker): bobs, blinks, twitches an ear, swishes its tail, waves, sends hearts.
// Animations are CSS (index.css, .cat …) so the cat costs nothing in script; reduced motion keeps it still.
import { cn } from '@/lib/utils';

const INK = '#4a3333';
const FUR = '#fff4e6';
const PATCH = '#ffcf9e';
const PINK = '#ff9db4';

export function Cat({ className, waving = true, hearts = true, title = 'A happy cat' }: { className?: string; waving?: boolean; hearts?: boolean; title?: string }) {
  return (
    <svg viewBox="0 0 170 160" className={cn('cat overflow-visible', className)} role="img" aria-label={title}>
      {hearts && (
        <g fill={PINK}>
          {[[128, 40, 0, '14px'], [140, 58, 0.7, '-10px'], [118, 30, 1.4, '6px']].map(([x, y, d, hx], i) => (
            <path key={i} className="heart" style={{ animationDelay: `${d}s`, ['--hx' as any]: hx }} d={`M${x} ${y} c-3-5-11-3-9 3 c1 3 9 8 9 8 s8-5 9-8 c2-6-6-8-9-3z`} />
          ))}
        </g>
      )}
      <g className="bob">
        {/* tail */}
        <g className="tail">
          <path d="M120 128 C150 126 158 100 146 84" fill="none" stroke={INK} strokeWidth="15" strokeLinecap="round" />
          <path d="M120 128 C150 126 158 100 146 84" fill="none" stroke={PATCH} strokeWidth="9.5" strokeLinecap="round" />
        </g>
        {/* body */}
        <ellipse cx="84" cy="118" rx="44" ry="31" fill={FUR} stroke={INK} strokeWidth="3" />
        <path d="M66 98 q18 10 36 0" fill="none" stroke={PATCH} strokeWidth="7" strokeLinecap="round" opacity=".7" />
        {/* feet */}
        <ellipse cx="66" cy="146" rx="12" ry="7" fill={FUR} stroke={INK} strokeWidth="3" />
        <ellipse cx="102" cy="146" rx="12" ry="7" fill={FUR} stroke={INK} strokeWidth="3" />
        {/* waving arm (behind the head's edge) */}
        {waving && (
          <g className="paw">
            <path d="M50 112 C38 104 30 92 27 78" fill="none" stroke={INK} strokeWidth="17" strokeLinecap="round" />
            <path d="M50 112 C38 104 30 92 27 78" fill="none" stroke={FUR} strokeWidth="11" strokeLinecap="round" />
            <circle cx="26" cy="73" r="10.5" fill={FUR} stroke={INK} strokeWidth="3" />
            <circle cx="26" cy="76" r="3.2" fill={PINK} />
            <circle cx="20.5" cy="69.5" r="1.9" fill={PINK} /><circle cx="26" cy="67" r="1.9" fill={PINK} /><circle cx="31.5" cy="69.5" r="1.9" fill={PINK} />
          </g>
        )}
        {/* ears */}
        <g className="ear-l">
          <path d="M44 52 L50 14 L78 36 Z" fill={FUR} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
          <path d="M52 44 L55 25 L69 37 Z" fill={PINK} />
        </g>
        <path d="M124 52 L118 14 L90 36 Z" fill={PATCH} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
        <path d="M116 44 L113 25 L99 37 Z" fill={PINK} />
        {/* head */}
        <ellipse cx="84" cy="70" rx="48" ry="41" fill={FUR} stroke={INK} strokeWidth="3" />
        <path d="M96 33 q16 4 26 22 q-14 -4 -24 -2 z" fill={PATCH} opacity=".9" />
        <path d="M84 30 l0 9 M76 31 l2 8 M92 31 l-2 8" stroke={PATCH} strokeWidth="3" strokeLinecap="round" />
        {/* eyes */}
        <g className="eye"><ellipse cx="66" cy="70" rx="7.5" ry="8.5" fill="#2b1c1c" /><circle cx="68.6" cy="66.5" r="2.8" fill="#fff" /><circle cx="64" cy="73" r="1.2" fill="#fff" /></g>
        <g className="eye"><ellipse cx="102" cy="70" rx="7.5" ry="8.5" fill="#2b1c1c" /><circle cx="104.6" cy="66.5" r="2.8" fill="#fff" /><circle cx="100" cy="73" r="1.2" fill="#fff" /></g>
        {/* cheeks, nose, mouth, whiskers */}
        <ellipse cx="55" cy="84" rx="7" ry="4" fill={PINK} opacity=".55" />
        <ellipse cx="113" cy="84" rx="7" ry="4" fill={PINK} opacity=".55" />
        <path d="M80.5 80 h7 l-3.5 4 z" fill={PINK} stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M78 87 q3 4 6 0 q3 4 6 0" fill="none" stroke={INK} strokeWidth="2.2" strokeLinecap="round" />
        <path d="M44 78 L28 74 M44 84 L28 86 M124 78 L140 74 M124 84 L140 86" stroke={INK} strokeWidth="1.8" strokeLinecap="round" opacity=".75" />
      </g>
    </svg>
  );
}

/** A small cat face for the brand mark. */
export function CatMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <path d="M6 12 L8 3 L14 8 Z M26 12 L24 3 L18 8 Z" fill="currentColor" />
      <ellipse cx="16" cy="17" rx="11" ry="10" fill="currentColor" />
      <circle cx="12" cy="17" r="1.8" fill="var(--background)" /><circle cx="20" cy="17" r="1.8" fill="var(--background)" />
      <path d="M14.5 21 q1.5 1.6 3 0" stroke="var(--background)" strokeWidth="1.3" fill="none" strokeLinecap="round" />
    </svg>
  );
}
