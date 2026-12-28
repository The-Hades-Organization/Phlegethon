# Exporting reports

Every tab has an **Exportar** button. It saves what is on screen: same tab, same open day or test, same filters. The replay of a test has none, because the report is the one of the test itself. The file is made in your browser and nothing is sent anywhere.

| Format | For | Contents |
|---|---|---|
| PDF | Reading, printing | Conclusion, filters, peaks against the limits, charts, tables. Long tables of readings are sampled, and the page says so |
| CSV | Spreadsheets | The main table of the view, every row |
| JSON | Programs | The whole report: every table, raw values, verdicts |

Files are named `phlegethon-<view>-<period or id>[-simulado].<ext>`. Simulated data is marked in the name, on every PDF page, in every CSV row and in the `origem` field of the JSON. The contents are in Brazilian Portuguese, like the panel.

A report shows which programs you use and when. Read it before you send it to someone.

## CSV

UTF-8 with BOM, `;` as separator, `,` as decimal mark, CRLF, and one header row with units. Dates are `YYYY-MM-DD HH:MM:SS` in local time. A missing reading is an empty cell, never 0. Text that a spreadsheet could run as a formula starts with `'`. The last two columns repeat the origin and the filters.

```python
pandas.read_csv(path, sep=";", decimal=",", encoding="utf-8-sig")
```

| View | One row for each |
|---|---|
| Dias | day |
| One day | minute |
| Comparar | use, or test phase, and sensor |
| Testes | test |
| One test, Agora | reading |

## JSON

`esquema` is `phlegethon.relatorio` and `versao` is 1. Rows are in `secoes[].tabela.linhas`, keyed by `colunas[].chave`, with units in `colunas[].unidade`. A missing reading is `null`.

`medido` is the raw difference, and `descontado` is the difference minus the change in outdoor air. `veredito` is one of `melhora`, `melhora-provavel`, `estavel`, `piora-provavel` and `piora`.

## Limits

- Outdoor air is an estimate, not the temperature of the room.
- When the readings stop without an end, the machine froze or lost power. The report does not say why.
- In the PDF, app names outside the Latin and Cyrillic scripts show as `?`. CSV and JSON keep them.
