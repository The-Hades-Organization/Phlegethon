// The modules of the panel read `location` when they load, and `bun test` has no browser.
Object.assign(globalThis, { location: { search: "", pathname: "/" } });
