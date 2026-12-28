// Os modulos do painel leem `location` ao carregar; no `bun test` nao ha navegador.
Object.assign(globalThis, { location: { search: "", pathname: "/" } });
