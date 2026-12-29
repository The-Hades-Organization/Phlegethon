// Just enough of "bun:test" for `tsc`, without the global types of Bun, which clash with the ones of the browser.
declare module "bun:test" {
  type Matchers = {
    toBe(x: unknown): void;
    toEqual(x: unknown): void;
    toContain(x: unknown): void;
    toMatch(x: RegExp | string): void;
    toHaveLength(n: number): void;
    toBeNull(): void;
    toBeUndefined(): void;
    toBeLessThan(n: number): void;
    toBeGreaterThan(n: number): void;
    not: Matchers;
  };
  export const describe: (name: string, f: () => void) => void;
  export const test: (name: string, f: () => void | Promise<void>) => void;
  export const expect: (x: unknown) => Matchers;
}
