# Exporting reports

Every tab has an **Exportar** button. It saves what is on screen: same tab, same open day or test, same filters. The replay of a test has none, because the report is the one of the test itself. The file is made in your browser and nothing is sent anywhere.

| Format | For | Contents |
|---|---|---|
| PDF | Reading, printing | Conclusion, filters, peaks against the limits, charts, tables. Long tables of readings are sampled, and the page says so |
| CSV | Spreadsheets | The main table of the view, every row |
| JSON | Programs | The whole report: every table, raw values, verdicts |

Files are named `phlegethon-<view>-<period or id>[-simulated].<ext>`, where the view is `days`, `day`, `compare-days`, `compare-usages`, `compare-runs`, `tests`, `test` or `now`. Simulated data is marked in the name, on every PDF page, in every CSV row and in the `origin` field of the JSON (`simulated` or `measured`). The text and the column headers are in Brazilian Portuguese, like the panel; the keys and codes of the JSON are in English.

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
| Comparar | usage, or test phase, and sensor |
| Testes | test |
| One test, Agora | reading |

## JSON

`schema` is `phlegethon.report` and `version` is 1. Rows are in `sections[].table.rows`, keyed by `columns[].key`, with units in `columns[].unit`; `main_table` is the id of the table that the CSV carries. A missing reading is `null`.

`raw` is the measured difference, and `adjusted` is the difference minus the change in outdoor air. `verdict` is one of `better`, `probably-better`, `same`, `probably-worse` and `worse`.

`limits` has the temperature limits and, in a report that shows the peak of the GPU power, the power limit in force at that peak. The CSV and the JSON of a test have the limit of each reading in the column `gpu_limit_w`. In the report of a day, the readings have the limit only with the filter on the GPU, and only if it moved.

On a machine with a battery, the CSV and the JSON have the power source of each reading, comparison and test in the column `power`. The PDF says it in the text and in the list of tests. Without a battery, the column does not exist.

## Kernel errors

The report of a day has the table `kernel_errors` in the PDF and the JSON: first and last time, number of records and text. Corrected PCIe errors from older builds go to `corrected_pcie_errors`. See [how repeats are grouped](data.md#kernel-errors).

The CSV of a day does not have them. It has one row for each measured minute, and an error can come more than once in a minute, or in a minute without a measurement. The report of **Dias** has one row for each day, so there the three formats carry the number of errors, and the CSV and JSON also the number of records. The cell is empty when nothing was recorded.

## Limits

- Outdoor air is an estimate, not the temperature of the room.
- When the readings stop without an end, the machine froze or lost power. The report does not say why.
- In the PDF, app names outside the Latin and Cyrillic scripts show as `?`. CSV and JSON keep them.
