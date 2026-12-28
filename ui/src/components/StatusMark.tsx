'use client';
// React Bits StatusMark: a dashed ring that closes, fills with the progress and draws a tick or a cross. Changed: it is
// always decorative (the text beside it says the same), a running mark needs a real progress, so nothing spins forever,
// and `draw` replays the last stroke when it first appears.

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { animate, useMotionValue } from 'motion/react';
import { useMovimento } from '@/painel/movimento';

export type StatusMarkStatus = 'pending' | 'running' | 'done' | 'failed';

interface StatusMarkProps {
  status: StatusMarkStatus;
  /** 0 to 1, for `running`. */
  progress?: number;
  size?: number;
  strokeWidth?: number;
  dashes?: number;
  draw?: boolean;
  /** Seconds before `draw` starts. */
  delay?: number;
  className?: string;
}

const UI = { type: 'spring' as const, duration: 0.3, bounce: 0 };
const MORPH = { duration: 0.3, ease: [0.77, 0, 0.175, 1] as [number, number, number, number] };
const IDLE_DASH = 0.3;

const StatusMark = ({ status: wanted, progress = 0, size = 28, strokeWidth = 2, dashes = 8, draw = false, delay = 0, className = '' }: StatusMarkProps) => {
  const { ativo } = useMovimento();
  const [waiting, setWaiting] = useState(draw && ativo);
  const status = waiting ? 'pending' : wanted;
  const r = 10 - strokeWidth / 2;
  const C = 2 * Math.PI * r;
  const P = C / dashes;
  const solid = status !== 'pending';
  const target = status === 'running' ? Math.min(1, Math.max(0, progress)) : 1;
  const mode = useMotionValue(solid ? 1 : 0);
  const arc = useMotionValue(target);
  const ring = useRef<SVGCircleElement>(null);

  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setWaiting(false), delay * 1000 + 30);
    return () => clearTimeout(timer);
  }, []);
  useLayoutEffect(() => {
    const write = () => {
      const m = mode.get();
      const a = arc.get();
      const dash = IDLE_DASH * P + (a * C - IDLE_DASH * P) * m;
      const gap = (1 - IDLE_DASH) * P + ((1 - a) * C - (1 - IDLE_DASH) * P) * m;
      ring.current?.setAttribute('stroke-dasharray', `${Math.max(0, dash)} ${Math.max(0, gap)}`);
      if (ring.current) ring.current.style.visibility = dash <= 0.01 ? 'hidden' : '';
    };
    write();
    const offs = [mode.on('change', write), arc.on('change', write)];
    return () => offs.forEach(off => off());
  }, [C, P]);
  useEffect(() => {
    if (!ativo) {
      mode.jump(solid ? 1 : 0);
      arc.jump(target);
      return undefined;
    }
    if (mode.get() === 0) arc.jump(target);
    const moves = [animate(mode, solid ? 1 : 0, MORPH), animate(arc, target, UI)];
    return () => moves.forEach(move => move.stop());
  }, [solid, target, ativo]);

  return (
    <span className={`sm-root ${className}`} data-status={status} data-still={ativo ? undefined : ''} aria-hidden="true" style={{ width: size, height: size, '--sm-stroke': strokeWidth } as CSSProperties}>
      <svg viewBox="0 0 24 24" width={size} height={size}>
        <circle className="sm-base" cx="12" cy="12" r={r} />
        <circle ref={ring} className="sm-ring" cx="12" cy="12" r={r} transform="rotate(-90 12 12)" />
        <path className="sm-check" d="M7.5 12.25 10.5 15.25 16.75 8.75" pathLength="1" />
        <path className="sm-cross" d="M8.5 8.5 15.5 15.5M15.5 8.5 8.5 15.5" pathLength="1" />
      </svg>
    </span>
  );
};

export default StatusMark;
