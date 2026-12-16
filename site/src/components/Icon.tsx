// Lightweight animated icons: lucide shapes with a motion spring (pop when activated, wiggle on hover), in place of
// animate-ui's icon module, which alone weighed 44 KB compressed. Same feel, a fraction of the size.
import * as React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { LucideIcon } from 'lucide-react';

type Props = { icon: LucideIcon; size?: number; className?: string; animate?: boolean; animateOnHover?: boolean; loop?: boolean; spin?: boolean };
export function Icon({ icon: I, size = 18, className, animate = false, animateOnHover = false, loop = false, spin = false }: Props) {
  const calm = useReducedMotion();
  const [hover, setHover] = React.useState(0);
  const pop = { scale: [1, 1.2, 0.95, 1], rotate: [0, -10, 6, 0] };
  const target = calm ? {} : spin && animate ? { rotate: 360 } : animate || hover ? pop : { scale: 1, rotate: 0 };
  return (
    <motion.span className="inline-flex" onHoverStart={animateOnHover ? () => setHover((h) => h + 1) : undefined}
      key={animateOnHover ? hover : undefined}
      animate={target}
      transition={spin ? { duration: 1, ease: 'linear', repeat: loop ? Infinity : 0 } : { duration: 0.5, ease: [0.215, 0.61, 0.355, 1], repeat: loop ? Infinity : 0, repeatDelay: 1.6 }}>
      <I size={size} className={className} strokeWidth={2} />
    </motion.span>
  );
}
