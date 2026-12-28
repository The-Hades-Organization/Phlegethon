'use client';
// React Bits BorderGlow: the border lights up on the side nearest to the pointer. Changed: the pointer writes CSS variables
// straight to the card (no re-render), colours come from the palette, `sweep` runs the light once around the card when its
// value changes, `running` keeps it going round for something in progress (15 frames per second, only CSS), the inner fill and
// the scrolling wrapper are gone and the tag is a prop.

import { useEffect, useRef, type CSSProperties, type HTMLAttributes, type PointerEvent, type ReactNode } from 'react';
import { animate } from 'motion/react';
import { useMovimento } from '@/painel/movimento';

interface BorderGlowProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'li';
  children: ReactNode;
  /** Goes around once when it changes, and on mount. */
  sweep?: string;
  running?: boolean;
  glowRadius?: number;
}

const BorderGlow = ({ as: Tag = 'div', children, sweep, running = false, glowRadius = 24, className = '', style, ...props }: BorderGlowProps) => {
  const { ativo } = useMovimento();
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !ativo || running || sweep === undefined) return undefined;
    let move: ReturnType<typeof animate> | undefined;
    // Only what is on screen sweeps, when it gets there.
    const seen = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      seen.disconnect();
      move = animate(0, 1, {
        duration: 1.1,
        ease: 'easeInOut',
        onUpdate: t => {
          el.style.setProperty('--bg-angle', `${110 + 360 * t}deg`);
          el.style.setProperty('--bg-near', String(Math.sin(Math.PI * t)));
        }
      });
    });
    seen.observe(el);
    return () => {
      seen.disconnect();
      move?.stop();
      el.style.setProperty('--bg-near', '0');
    };
  }, [sweep, running, ativo]);

  const follow = (e: PointerEvent<HTMLElement>) => {
    if (running || e.pointerType === 'touch') return;
    const box = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - box.left - box.width / 2;
    const dy = e.clientY - box.top - box.height / 2;
    const edge = Math.max(Math.abs(dx) / (box.width / 2), Math.abs(dy) / (box.height / 2));
    e.currentTarget.style.setProperty('--bg-angle', `${(Math.atan2(dy, dx) * 180) / Math.PI + 90}deg`);
    e.currentTarget.style.setProperty('--bg-near', String(Math.min(1, Math.max(0, (edge - 0.2) / 0.8))));
  };

  return (
    <Tag
      ref={ref as never}
      className={`bg-root ${className}`}
      data-running={running && ativo ? '' : undefined}
      style={{ '--bg-radius': `${glowRadius}px`, ...style } as CSSProperties}
      onPointerMove={follow}
      onPointerLeave={e => !running && e.currentTarget.style.setProperty('--bg-near', '0')}
      {...props}
    >
      <span className="bg-edge" aria-hidden="true" />
      <span className="bg-halo" aria-hidden="true"><span /></span>
      {children}
    </Tag>
  );
};

export default BorderGlow;
