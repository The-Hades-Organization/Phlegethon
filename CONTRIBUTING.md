# Contributing to Phlegethon

**English** · [Português (Brasil)](#contribuindo-com-o-phlegethon)

Thanks for your interest. Issues and pull requests are welcome in English or Brazilian Portuguese.

## Before you start

- For a bug, open an issue with what you ran, what you got, what you expected, and the output of `phlegethon --version` and `phlegethon sensors`. Never attach your database: it shows which programs you use and when.
- For a new feature or a behavior change, open an issue first so we can agree on the design before you write code.
- Security problems go through [SECURITY.md](SECURITY.md), never through a public issue.

## Development

You need Rust (`rust-toolchain.toml` pins the version) and [Bun](https://bun.sh). The commands CI runs:

```sh
(cd ui && bun install --frozen-lockfile && bun run check && bun run test && bun run build)
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
```

No test puts load on the machine. To work on the panel with data, generate the simulated week in a separate directory, serve it and start Vite, which forwards `/api` to port 8766:

```sh
export PHLEGETHON_DATA=/tmp/phlegethon-dev
cargo run -p phlegethon -- demo
cargo run -p phlegethon -- serve &
(cd ui && bun run dev)      # open the address it prints, with ?demo=1
```

[docs/architecture.md](docs/architecture.md) explains the crates and how data flows.

## Pull requests

- Keep each pull request to one change, with tests for the behavior it adds or fixes.
- A change to a load-test limit, the watchdog or the checks of the API needs a test showing that the refusal still refuses.
- Never commit a database, a load-test log or a weather cache of a real machine. CI refuses them.
- The panel may stay open while a game runs. An animation has to say something, stop when nothing changes and respect `prefers-reduced-motion`.
- Simulated data is always labeled, and the panel never states a cause it did not measure.
- Everything a program reads is in English: code, comments, file names, the API, the database and the words of the log. Everything a person reads in the tool is in Brazilian Portuguese: the panel, the messages and the reasons in the log. Old Portuguese names live only in `crates/core/src/legacy.rs`.
- Documentation lives in `docs/` in English. Update it, and both READMEs, when you change something they describe. Add a line to `CHANGELOG.md` under `Unreleased`.
- Commit messages follow `<type>(<scope>): <description>`, with `type` one of `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci` or `perf`.

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).

---

# Contribuindo com o Phlegethon

Issues e pull requests são bem-vindos em português ou inglês.

- **Bug:** abra uma issue com o que você rodou, o que saiu, o que era esperado e a saída de `phlegethon --version` e `phlegethon sensors`. Nunca anexe seu banco: ele mostra quais programas você usa e quando.
- **Funcionalidade nova ou mudança de comportamento:** abra uma issue antes, para combinarmos o desenho antes do código.
- **Segurança:** pelo [SECURITY.md](SECURITY.md), nunca por issue pública.
- **Desenvolvimento:** Rust, na versão do `rust-toolchain.toml`, e [Bun](https://bun.sh). Os comandos do CI e o modo de trabalhar no painel com dados simulados estão na seção em inglês acima. Nenhum teste automático força a máquina.
- **Pull request:** uma mudança por PR, com testes. Mudança em limite do teste de carga, no vigia ou nas checagens da API precisa de teste mostrando que a recusa continua recusando. Nunca inclua banco, log de teste ou cache de clima de uma máquina real. Animação precisa dizer algo, parar quando nada muda e respeitar `prefers-reduced-motion`.
- **Idioma:** o que um programa lê fica em inglês (código, comentários, nomes de arquivo, API, banco, palavras do log e `docs/`); o que uma pessoa lê na ferramenta fica em português (painel, mensagens e motivos no log). Atualize os dois READMEs e o `CHANGELOG.md`.
- **Commits:** `<tipo>(<escopo>): <descrição>`, com os tipos da lista em inglês.

Ao contribuir, você concorda que sua contribuição fica sob a [licença MIT](LICENSE).
