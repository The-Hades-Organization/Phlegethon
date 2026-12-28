'use client';
// React Bits LatticeLoader: a grid of cells lit in a pattern while something loads. Changed: only the waiting state, no
// timer, the `orbit` pattern, keyframes in componentes.css. It stops when the panel's motion is off.

import type { CSSProperties } from 'react';

const CELLS = [0, 1, 2, 7, null, 3, 6, 5, 4];
const STEP = 108;
const CYCLE = 8 * STEP;

export default function LatticeLoader({ label, cellSize = 9, className = '' }: { label: string; cellSize?: number; className?: string }) {
  return (
    <span className={`ll-root ${className}`} role="status">
      <span className="ll-grid" aria-hidden="true" style={{ '--ll-cell': `${cellSize}px`, '--ll-cycle': `${CYCLE}ms` } as CSSProperties}>
        {CELLS.map((unit, i) => (
          <span key={i} data-hole={unit == null ? '' : undefined} style={unit == null ? undefined : { animationDelay: `${unit * STEP - CYCLE * 2}ms` }} />
        ))}
      </span>
      <span>{label}</span>
    </span>
  );
}
