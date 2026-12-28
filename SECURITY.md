# Security policy

**English** · [Português (Brasil)](#política-de-segurança)

Phlegethon records which programs you use and when, and it can put your machine under full load. A bug that shows the history to someone else, or that starts the load or gets past its cut-offs without your consent, is a security issue.

## Reporting a vulnerability

Report it privately through GitHub Security Advisories: **Security → Report a vulnerability** on this repository ([direct link](https://github.com/The-Hades-Organization/Phlegethon/security/advisories/new)). Please do not describe the problem in a public issue, a pull request or a discussion.

If GitHub does not show you that form, open a [public issue](https://github.com/The-Hades-Organization/Phlegethon/issues/new) that says only that you have a security report for Phlegethon, with no other detail. The maintainer then opens a private advisory and invites you to it.

Include the version (`phlegethon --version`), the steps that reproduce the problem, what happened and what you expected. Do not send your database.

## Supported versions

Only the latest version on `main`, until there is a release.

## What is in scope

- **The panel and its API**: another site open in the browser that reads the history or starts or stops the load test; a request accepted with another host name; a path that leaves the data directory.
- **The load test**: a cut-off, the watchdog or the single-test lock that does not hold; load that goes on after the test ended or died.
- **The collector**: a window title, a visited site or anything else outside [what is recorded](docs/data.md) that ends up in the database.

## What is not in scope

- Another program that runs as your own user. It can already read your files and start the load by itself.
- A machine that shuts down or freezes under load: showing that is the purpose of the test. Read [the load test](docs/load-test.md) first.

---

# Política de segurança

O Phlegethon registra quais programas você usa e quando, e pode pôr sua máquina em carga máxima. É problema de segurança uma falha que mostre o histórico a outra pessoa, ou que inicie a carga ou passe dos cortes sem o seu consentimento.

Relate em particular pelo GitHub: **Security → Report a vulnerability** ([link direto](https://github.com/The-Hades-Organization/Phlegethon/security/advisories/new)). Não descreva o problema numa issue pública. Se o formulário não aparecer, abra uma issue dizendo apenas que você tem um relato de segurança. Informe a versão, os passos, o que aconteceu e o que era esperado. Não envie seu banco de dados.

Só a versão mais recente da `main` recebe correções, até existir uma release. O que está e o que não está no escopo é a lista em inglês acima.
