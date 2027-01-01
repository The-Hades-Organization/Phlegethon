<p align="center">
  <img src="assets/banner.svg" alt="Phlegethon: as temperaturas do seu PC, guardadas dia após dia. Sessões por programa e um teste de carga em etapas, comparados ao longo do tempo." width="100%">
</p>

# Phlegethon

[![CI](https://github.com/The-Hades-Organization/Phlegethon/actions/workflows/ci.yml/badge.svg)](https://github.com/The-Hades-Organization/Phlegethon/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Rust 1.96+](https://img.shields.io/badge/rust-1.96%2B-orange.svg)

[English](README.md) · **Português (Brasil)**

O Phlegethon guarda o histórico de saúde de um PC com Linux. Ele mede CPU, GPU, SSD e memória do momento em que a máquina liga até desligar, agrupa as leituras por dia e por programa, faz um teste de carga em etapas e mostra o que melhorou ou piorou desde outro dia.

É para quem trocou o cooler, limpou o gabinete ou teve um travamento no meio do jogo e quer saber, por medição, se a máquina está mais saudável. Tudo fica na sua máquina.

[Site](https://phlegethon-hades.vercel.app/pt-br/) · [Arquitetura](docs/architecture.md) · [Dados](docs/data.md) · [Teste de carga](docs/load-test.md) · [Changelog](CHANGELOG.md)

> [!NOTE]
> Ainda não há release: a instalação é [a partir do código](#instalação). O painel e as mensagens estão só em português do Brasil, e as páginas de `docs/`, em inglês. Leia os [limites](#limites) antes de confiar nele.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/panel-dark.png">
    <img src="assets/panel-light.png" alt="O painel com uma semana simulada: o resumo do período, as máximas em relação aos limites e uma linha por dia com jogos, testes, paradas inesperadas e o que melhorou ou piorou." width="100%">
  </picture>
</p>

Se esta ferramenta foi útil para você, considere deixar uma ⭐: ajuda outras pessoas a encontrá-la.

## O que ele faz

- **Mede o dia todo.** Um serviço de usuário leve faz uma leitura a cada 5 segundos, ou a cada 2 sob carga. Sob carga, cada leitura vai para o disco na hora, então o histórico chega até o momento de um travamento.
- **Agrupa por dia e por programa.** Cada programa recebe os minutos em que ficou em foco, no Hyprland. Cada jogo da Steam aberto tem os próprios números, com os minutos em foco separados dos minutos em segundo plano.
- **Compara o que é comparável.** Máquina sem uso com máquina sem uso, e um jogo com ele mesmo. A diferença medida e a que desconta o ar de fora aparecem lado a lado.
- **Testa sob carga.** CPU, GPU, RAM e SSD, em dez fases e 24 minutos, com cortes por temperatura, um vigia e um registro que sobrevive a queda de energia.
- **Exporta o que está na tela.** Cada aba salva o relatório em PDF, CSV ou JSON, com os filtros em uso.
- **Diz o que não sabe.** Um registro sem fim aparece como travamento ou perda de energia, nunca com uma causa. Dado simulado sempre vem identificado.

## Instalação

Você precisa de Linux com systemd, Git, um compilador C, Rust 1.96 ou mais novo e [Bun](https://bun.sh). A leitura da GPU pede uma placa NVIDIA, e o teste de carga pede também OpenCL.

```sh
git clone https://github.com/The-Hades-Organization/Phlegethon.git
cd Phlegethon
(cd ui && bun install --frozen-lockfile && bun run build)
cargo build --release --locked
./target/release/phlegethon sensors    # o que dá para ler nesta máquina
./target/release/phlegethon install
```

O `install` não precisa de root. Ele copia o binário para `~/.local/bin`, cria um atalho no menu com ícone e liga o coletor agora e a cada login. Para medir desde a inicialização, antes do login, rode `loginctl enable-linger`.

## Primeiros passos

```sh
phlegethon open      # o painel, no navegador; também está no menu
phlegethon demo      # uma semana simulada: abra http://127.0.0.1:8766/?demo=1
phlegethon test      # o teste de carga; leia antes docs/load-test.md
```

Para comparar os dias levando em conta o ar de fora, ponha seu local em `~/.config/phlegethon/config.toml` e reinicie os serviços. O [data.md](docs/data.md#configuration) tem todas as chaves:

```toml
[location]
city = "Belo Horizonte"
latitude = -19.9
longitude = -43.9
timezone = "America/Sao_Paulo"
```

## Comandos

| Comando | O que faz |
|---|---|
| `phlegethon collect` | Mede até ser parado. É o que o serviço roda |
| `phlegethon serve` | Serve o painel em `127.0.0.1:8766` |
| `phlegethon open [--test]` | Inicia o painel e abre no navegador, ou vai direto à confirmação do teste de carga |
| `phlegethon test [--validate]` | Faz o teste de carga, ou 8 segundos de carga leve para conferir os sensores |
| `phlegethon sensors` | Mostra uma leitura de cada sensor |
| `phlegethon demo` | Gera a semana simulada |
| `phlegethon install` | Instala ou atualiza na sua pasta pessoal |

## Seus dados

O histórico mostra quais programas você usa e quando. Ele fica em `~/.local/share/phlegethon`, e o painel só responde na sua máquina. Títulos de janelas e sites visitados nunca são gravados, e `[focus] enabled = false` desliga o registro do programa em foco. Só o ar de fora usa a rede, pelo [Open-Meteo](https://open-meteo.com/), e apenas se você informar um local. O [data.md](docs/data.md) lista cada leitura.

## Limites

- **Ele não descobre a causa.** Mostra quando e a que temperatura a máquina parou. Se foi a fonte, um cabo ou um driver, é você quem investiga.
- **Passar no teste é um bom sinal, não uma garantia.** A carga é moderada, para que testes de meses diferentes possam ser comparados. Um jogo pode exigir mais.
- **O ar de fora não é a temperatura do quarto**, então a diferença descontada é uma pista.
- **Usado em uma só máquina até agora:** AMD Ryzen com vídeo integrado, placa NVIDIA, SSD NVMe e CachyOS. Em outro hardware pode faltar um sensor; ele aparece como ausente, não como zero.
- **A GPU só é lida em placas NVIDIA.** Sem uma, a CPU, o SSD e a memória continuam sendo gravados, mas o teste de carga não roda.
- **Os erros do kernel dependem de acesso ao journal do sistema.** Se o seu usuário não puder ler o journal, nenhum é gravado. Na GPU, só as mensagens do driver da NVIDIA são procuradas.
- **Sem tensões.** Placas-mãe comuns raramente expõem tensões confiáveis no Linux, então um problema na fonte só aparece pelos efeitos.
- **O programa em foco depende do Hyprland.** Em outro ambiente, só os jogos da Steam são separados, porque são detectados pelo processo. Jogos de outras lojas contam apenas enquanto estão em foco. Comparar o mesmo jogo entre dias usa os minutos em foco, então também pede Hyprland.

## Documentação

| Página | Assunto |
|---|---|
| [Arquitetura](docs/architecture.md) | Crates, decisões e a API local |
| [Dados](docs/data.md) | O que é gravado, onde, quanto ocupa e a configuração |
| [Teste de carga](docs/load-test.md) | Fases, cortes e como ler o resultado |
| [Exportação](docs/export.md) | Relatórios em PDF, CSV e JSON, e seus campos |

## Como contribuir

Issues e pull requests são bem-vindos em português ou inglês. Leia antes o [CONTRIBUTING.md](CONTRIBUTING.md). O CI roda:

```sh
(cd ui && bun install --frozen-lockfile && bun run check && bun run test && bun run build)
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
```

## Segurança e licença

Relate vulnerabilidades em particular, como diz o [SECURITY.md](SECURITY.md). Nunca descreva uma em issue pública.

O Phlegethon é distribuído sob a [licença MIT](LICENSE). Os componentes animados do painel vêm do React Bits e mantêm a licença própria: veja o [THIRD-PARTY.md](THIRD-PARTY.md).
