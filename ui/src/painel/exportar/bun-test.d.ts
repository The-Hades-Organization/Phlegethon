// O bastante de "bun:test" para o `tsc`, sem trazer os tipos globais do Bun, que brigam com os do navegador.
declare module "bun:test" {
  type Espera = { toBe(x: unknown): void; toEqual(x: unknown): void; toContain(x: unknown): void; toMatch(x: RegExp | string): void; toHaveLength(n: number): void; toBeNull(): void; toBeUndefined(): void; toBeLessThan(n: number): void; toBeGreaterThan(n: number): void; not: Espera };
  export const describe: (nome: string, f: () => void) => void;
  export const test: (nome: string, f: () => void | Promise<void>) => void;
  export const expect: (x: unknown) => Espera;
}
