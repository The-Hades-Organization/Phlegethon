'use client';
// React Bits SpringCheck: the box swells with a spring while the tick is drawn. Changed: no struck-through label (this is a
// consent, not a done task), colours from CSS, a lucide tick and the panel's motion setting.

import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { animate, useMotionValue, useMotionValueEvent } from 'motion/react';
import { useMovimento } from '@/painel/movimento';

interface SpringCheckProps {
  children: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

const SpringCheck = ({ children, checked, onChange, className = '' }: SpringCheckProps) => {
  const { ativo } = useMovimento();
  const t = useMotionValue(checked ? 1 : 0);
  const box = useRef<HTMLSpanElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const tick = useRef<SVGPathElement>(null);
  const write = (value: number) => {
    if (box.current) box.current.style.transform = `scale(${1 + 0.35 * Math.max(0, value - 1)})`;
    if (fill.current) fill.current.style.transform = `scale(${Math.max(0, value)})`;
    if (tick.current) tick.current.style.strokeDashoffset = String(1 - clamp01((value - 0.26) / 0.74));
  };
  useMotionValueEvent(t, 'change', write);
  useLayoutEffect(() => write(t.get()));
  useEffect(() => {
    const target = checked ? 1 : 0;
    if (!ativo) {
      t.jump(target);
      return undefined;
    }
    const move = animate(t, target, { type: 'spring', visualDuration: 0.24, bounce: 0.45 });
    return () => move.stop();
  }, [checked, ativo, t]);
  return (
    <button type="button" role="checkbox" aria-checked={checked} className={`sc-root ${className}`} onClick={() => onChange(!checked)}>
      <span ref={box} className="sc-box" aria-hidden="true">
        <span ref={fill} className="sc-fill" />
        <svg viewBox="0 0 24 24"><path ref={tick} d="m4 12 5 5L20 6" pathLength={1} strokeDasharray={1} /></svg>
      </span>
      <span>{children}</span>
    </button>
  );
};

export default SpringCheck;
