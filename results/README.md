# Aurora DB 1.2 verification results

The Windows x64 run used Node.js 24.22.0 and Clang 21.1.5. The engine and native comparison suites completed with **22 passed, 0 failed and 0 skipped**. These results describe the local run of the source at commit aa4d443. The GitHub Actions run has its own status.

| Check | Passed | What the run covered |
| --- | ---: | --- |
| SQL parsing and constraints | 2 | Apostrophes, malformed input, invalid writes and preservation of a pending edit |
| Tree and planner | 3 | Splits, linked leaves, boundary keys, range estimates, indexed joins and hash joins |
| Concurrency | 2 | Isolation between sessions, deadlock detection, victim rollback and lock release |
| Storage and recovery | 6 | Eviction, cross-page values, process exit, truncated and corrupt records, replay after checkpoint and format upgrade |
| C++20 comparison | 9 | Matching fields, counts and rows for lookups, missing keys, filtering, ordering, Kannada text, aggregation, joins and zero limits |
| **Total** | **22** | **All passed** |

## Reproduce the checks

From the project root, with Node.js 24 and a [supported compiler](../README.md#optional-c20-executor), run these commands in order.

```sh
node scripts/build-native.mjs
node --test
node scripts/measure.mjs
```

If the native executable has not been built, the nine C++ comparisons are skipped. The storage tests use temporary databases. The benchmark creates its own generated dataset and updates the root benchmark report.

## Performance evidence

The [recorded measurements](benchmark.csv) cover 10,000, 100,000 and 1,000,000 rows. The [method and timing table](../BENCHMARK.md) explain the warmups, seven measured pairs per size and the limits of the in-memory measurement.

For the million-row lookup, both JavaScript access paths returned ID 870000. The median was 0.04290 ms for the B+ tree and 21.96070 ms for a sequential scan. The separate C++ verification checked agreement on results. These timing figures do not compare C++ with JavaScript.
