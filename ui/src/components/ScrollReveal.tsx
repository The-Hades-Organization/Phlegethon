'use client';
// React Bits ScrollReveal in its `enter` mode with the `rise` effect: the words of a heading rise out of a mask when it
// comes into view. Changed: the tag is a prop, the Web Animations API and an IntersectionObserver replace GSAP and
// ScrollTrigger (nothing left inline, no scroll listener) and the text sits in its final place from the first paint.

import { Fragment, useLayoutEffect, useRef, type HTMLAttributes } from 'react';
import { calm } from '@/lib/calm';

interface ScrollRevealProps extends Omit<HTMLAttributes<HTMLHeadingElement>, 'children'> {
  children: string;
  as?: 'h2' | 'h3';
  /** Milliseconds between words; the whole heading always fits in 600 ms. */
  stagger?: number;
  duration?: number;
}

const ScrollReveal = ({ children: text, as: Tag = 'h2', stagger = 45, duration = 420, ...props }: ScrollRevealProps) => {
  const ref = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || calm()) return undefined;
    const pieces = Array.from(el.querySelectorAll<HTMLElement>('[data-piece]'));
    const gap = Math.min(stagger, (600 - duration) / Math.max(1, pieces.length - 1));
    const play = () =>
      pieces.forEach((piece, i) =>
        piece.animate([{ transform: 'translateY(105%) rotate(4deg)', opacity: 0.2 }, {}], {
          duration,
          delay: i * gap,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'backwards'
        })
      );
    const stop = () => pieces.forEach(piece => piece.getAnimations().forEach(running => running.cancel()));
    const box = el.getBoundingClientRect();
    if (box.top < innerHeight && box.bottom > 0) {
      play();
      return stop;
    }
    const seen = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      seen.disconnect();
      if (!calm()) play();
    });
    seen.observe(el);
    return () => {
      seen.disconnect();
      stop();
    };
  }, [text]);

  return (
    <Tag ref={ref} aria-label={text} {...props}>
      <span aria-hidden="true">
        {text.split(/ +/).map((word, i) => (
          <Fragment key={i}>
            {i > 0 && ' '}
            <span className="sr-word"><span className="sr-piece" data-piece="">{word}</span></span>
          </Fragment>
        ))}
      </span>
    </Tag>
  );
};

export default ScrollReveal;
