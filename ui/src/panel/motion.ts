import { useSyncExternalStore } from "react";

// One choice for the whole panel: backgrounds and every other animation.
const KEY = "phlegethon:motion";
const REDUCED = "(prefers-reduced-motion: reduce)";

function readChoice(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

let on = readChoice();
const listeners = new Set<() => void>();
const isReduced = () => matchMedia(REDUCED).matches;
const notify = () => {
  document.documentElement.dataset.motion = on && !isReduced() ? "on" : "off";
  listeners.forEach(listener => listener());
};

function fromAnotherTab(e: StorageEvent) {
  if (e.key !== KEY && e.key !== null) return;
  on = readChoice();
  notify();
}

function subscribe(listener: () => void) {
  if (!listeners.size) {
    matchMedia(REDUCED).addEventListener("change", notify);
    addEventListener("storage", fromAnotherTab);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    matchMedia(REDUCED).removeEventListener("change", notify);
    removeEventListener("storage", fromAnotherTab);
  };
}

export function setMotion(value: boolean) {
  on = value;
  try {
    localStorage.setItem(KEY, value ? "on" : "off");
  } catch {
    // it lasts until the page is closed
  }
  notify();
}

/** `active`: may move now. `on`: only the person's choice, for the switch. In CSS use `:root[data-motion=off]`. */
export function useMotion() {
  const chosen = useSyncExternalStore(subscribe, () => on);
  const reduced = useSyncExternalStore(subscribe, isReduced);
  return { active: chosen && !reduced, on: chosen, reduced };
}

/** The same answer outside React: true when nothing may move. */
export const calm = () => document.documentElement.dataset.motion === "off";

/** Plays elements from a state to the one CSS gives them, one after the other. Nothing stays inline; returns how to stop. */
export function enter(elements: Element[], from: Keyframe, options: KeyframeAnimationOptions, stagger = 0) {
  if (calm()) return;
  const { delay = 0 } = options;
  const running = elements.map((element, i) =>
    element.animate([from, {}], { ...options, delay: delay + i * stagger, fill: "backwards" }),
  );
  return () => running.forEach(animation => animation.cancel());
}

// The attribute exists from the first paint, before any component. `bun test` has no document.
if (typeof document !== "undefined") notify();
