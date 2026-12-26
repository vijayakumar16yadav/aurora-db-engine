# Reproducible lookup benchmark

win32 / x64 / v24.22.0 / AMD Ryzen 7 7445HS w/ Radeon 740M Graphics

Run `node scripts/measure.mjs` to replace this report with results from your computer. Each size uses a new worker. The generator inserts integer IDs in ascending order. Both paths fetch the key at 87% of the ID range, alternating execution order over two warmups and seven measured pairs. Times are medians. All nine pairs must agree on the returned row.

| Rows | Tree levels | Build (ms) | Index (ms) | Scan (ms) | Rows examined, index / scan |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 10000 | 4 | 11.52 | 0.03820 | 0.46030 | 1 / 10000 |
| 100000 | 4 | 75.39 | 0.05390 | 3.54080 | 1 / 100000 |
| 1000000 | 5 | 593.32 | 0.04290 | 21.96070 | 1 / 1000000 |

These are warm JavaScript execution times on generated in-memory tables. They exclude parsing, network and disk I/O. Build time includes data generation and index construction. Rows examined counts candidate rows, excluding tree key comparisons. A million-row lookup does not measure a million individual durable writes.
