'use client';
// React Bits HoldButton: press and hold to confirm. Kept: the fill with a wavy crest, the drain on release, cancelling on
// drift, blur, Escape or a hidden tab. Changed: colours come from CSS, texts are props, the panel's motion setting is
// followed, and an activation that has no press to hold (screen reader, voice control) confirms on the second one.

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { useMovimento } from '@/painel/movimento';

interface HoldButtonProps {
  children: ReactNode;
  /** Shown while the action runs, right after a complete hold. */
  doneLabel: ReactNode;
  /** Read together with the button. */
  hint: string;
  /** Announced after the first activation without a press. */
  againHint: string;
  onHold: () => void;
  /** A press too short to count. */
  onTap?: () => void;
  holdTime?: number;
  releaseTime?: number;
  disabled?: boolean;
  className?: string;
}

type Phase = 'idle' | 'holding' | 'done';

const TAP_MS = 250;
const HIT_PAD = 10;
const RESET_MS = 1200;
const ARMED_MS = 8000;
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

const HoldButton = ({ children, doneLabel, hint, againHint, onHold, onTap, holdTime = 1200, releaseTime = 220, disabled = false, className = '' }: HoldButtonProps) => {
  const { ativo } = useMovimento();
  const [phase, setPhase] = useState<Phase>('idle');
  const [armed, setArmed] = useState(false);
  const phaseRef = useRef<Phase>('idle');
  const byKey = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const press = useRef({ id: null as number | null, start: 0, rect: null as DOMRect | null });
  const timers = useRef({ complete: 0, reset: 0, armed: 0 });
  const motion = useRef({ raf: 0, p: 0 });
  const hintId = useId();

  const go = (next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  };
  const drive = (to: number, duration: number, ease: (t: number) => number) => {
    const m = motion.current;
    const from = m.p;
    const start = performance.now();
    cancelAnimationFrame(m.raf);
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      m.p = from + (to - from) * ease(t);
      button.current?.style.setProperty('--hb-p', m.p.toFixed(4));
      if (t < 1) m.raf = requestAnimationFrame(step);
    };
    m.raf = requestAnimationFrame(step);
  };
  const finish = () => {
    clearTimeout(timers.current.complete);
    clearTimeout(timers.current.armed);
    setArmed(false);
    press.current.id = null;
    go('done');
    onHold();
    timers.current.reset = window.setTimeout(() => {
      go('idle');
      drive(0, releaseTime, easeOut);
    }, RESET_MS);
  };
  const begin = (key: boolean) => {
    if (disabled || phaseRef.current !== 'idle' || !button.current) return false;
    byKey.current = key;
    press.current.start = performance.now();
    press.current.rect = button.current.getBoundingClientRect();
    go('holding');
    drive(1, holdTime, t => t);
    timers.current.complete = window.setTimeout(() => phaseRef.current === 'holding' && finish(), holdTime);
    return true;
  };
  const release = (drifted = false) => {
    press.current.id = null;
    if (phaseRef.current !== 'holding') return;
    clearTimeout(timers.current.complete);
    go('idle');
    drive(0, releaseTime, easeOut);
    if (!drifted && performance.now() - press.current.start < TAP_MS) onTap?.();
  };
  const releaseRef = useRef(release);
  releaseRef.current = release;

  const endPointer = (e: PointerEvent, drifted = false) => {
    if (e.pointerId === press.current.id) release(drifted);
  };
  const move = (e: PointerEvent) => {
    const r = press.current.rect;
    if (e.pointerId !== press.current.id || !r) return;
    if (e.clientX < r.left - HIT_PAD || e.clientX > r.right + HIT_PAD || e.clientY < r.top - HIT_PAD || e.clientY > r.bottom + HIT_PAD) release(true);
  };
  const keyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && phaseRef.current === 'holding') {
      e.stopPropagation();
      release(true);
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) begin(true);
    }
  };
  const keyUp = (e: KeyboardEvent) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (byKey.current) release();
  };
  // Mouse and touch clicks have detail >= 1 and key presses are prevented: what is left comes from assistive technology.
  const assistive = (detail: number) => {
    if (detail !== 0 || disabled || phaseRef.current !== 'idle') return;
    if (armed) return finish();
    setArmed(true);
    timers.current.armed = window.setTimeout(() => setArmed(false), ARMED_MS);
  };

  useEffect(() => {
    if (disabled) releaseRef.current(true);
  }, [disabled]);
  useLayoutEffect(() => {
    const el = button.current;
    if (!el) return undefined;
    const observer = new ResizeObserver(() => {
      el.style.setProperty('--hb-w', `${el.offsetWidth}px`);
      el.style.setProperty('--hb-h', `${el.offsetHeight}px`);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (phase !== 'holding') return undefined;
    const cancel = () => releaseRef.current(true);
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => {
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', cancel);
    };
  }, [phase]);
  useEffect(() => {
    const t = timers.current;
    const m = motion.current;
    return () => {
      clearTimeout(t.complete);
      clearTimeout(t.reset);
      clearTimeout(t.armed);
      cancelAnimationFrame(m.raf);
    };
  }, []);

  const label = <span className="hb-label">{phase === 'done' ? doneLabel : children}</span>;
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`hb-root ${className}`}
        disabled={disabled}
        data-phase={phase}
        data-still={ativo ? undefined : ''}
        aria-describedby={hintId}
        style={{ '--hb-hold': `${holdTime}ms`, '--hb-cycles': holdTime / 900 } as CSSProperties}
        onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary || !begin(false)) return;
          press.current.id = e.pointerId;
          e.currentTarget.focus({ preventScroll: true });
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch { /* the pointer may already be gone */ }
        }}
        onPointerMove={move}
        onPointerUp={e => endPointer(e)}
        onPointerCancel={e => endPointer(e, true)}
        onLostPointerCapture={e => endPointer(e, true)}
        onBlur={() => release(true)}
        onKeyDown={keyDown}
        onKeyUp={keyUp}
        onClick={e => assistive(e.detail)}
        onContextMenu={e => e.preventDefault()}
      >
        {label}
        <span className="hb-clip" aria-hidden="true">
          <span className="hb-fill">{label}</span>
          <span className="hb-crest">{label}</span>
        </span>
      </button>
      <span id={hintId} className="sr-only">{hint}</span>
      <span className="sr-only" role="status">{armed ? againHint : ''}</span>
    </>
  );
};

export default HoldButton;
