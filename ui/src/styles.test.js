import { expect, test } from "bun:test";
import { Glob } from "bun";

/** Set by Base UI on the popups it positions. */
const BASE_UI = ["--available-height", "--anchor-width", "--transform-origin"];

// An undefined one invalidates the whole declaration without any error: that is how every option of a segment looked
// selected.
test("every custom property without a fallback is defined", async () => {
  const files = await Array.fromAsync(new Glob("**/*.{css,ts,tsx}").scan(import.meta.dir));
  const source = (await Promise.all(files.map(f => Bun.file(`${import.meta.dir}/${f}`).text()))).join("\n");
  const defined = new Set([...source.matchAll(/(--[\w-]+)["']?\s*:/g)].map(m => m[1]));
  const used = new Set([...source.matchAll(/var\((--[\w-]+)\)/g)].map(m => m[1]));
  expect([...used].filter(name => !defined.has(name) && !BASE_UI.includes(name))).toEqual([]);
});
