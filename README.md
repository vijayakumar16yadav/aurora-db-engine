# Aurora DB

[Verification results · 22 checks passed](results/README.md) · [Benchmark data](results/benchmark.csv) · [SQL examples](examples.sql)

Explore a relational database engine through an electronics lab inventory. Compare two access paths for the same query, make two transactions compete for a lock, and inspect what survives a restart.

This educational project uses **Node.js 24**, its standard library and an optional C++20 SELECT executor. It implements the SQL parser, relational operators, primary index, transactions, write-ahead log and page cache directly. The browser client uses plain HTML, CSS and JavaScript. It is independent of Amazon Aurora.

**Measured example** · With one million generated rows, the index examined one candidate and a sequential scan examined one million. [View the recorded timings and measurement method](BENCHMARK.md).

## How a query reaches disk

```mermaid
flowchart TD
  A["SQL editor"] --> B["Parser and session locks"]
  B --> C["Planner"]
  C --> D["B+ tree lookup"]
  C --> E["Sequential scan"]
  D --> F["Row references"]
  E --> F
  F --> G{"Cached page?"}
  G -->|Yes| H["Read cached bytes"]
  G -->|No| I["Read 4 KiB from disk"]
  H --> J["Verify row and project fields"]
  I --> J
  B --> K["Private edits"]
  K --> L["Flush commit to journal"]
  L --> M["Publish changes in memory"]
  M --> N["Checkpoint to paged file"]
```

## Start in VS Code

1. Open the folder containing this README and server.mjs.
2. Press **F5** and choose **Aurora DB | Open workbench** if asked. The browser opens when the server starts.
3. If the server is already running, visit [http://127.0.0.1:4317](http://127.0.0.1:4317). Stop a debugging session with Shift+F5.

The terminal alternative is `node server.mjs`. Open the same address and use Ctrl+C to stop. No packages need to be downloaded. Only one server can use this port. Your first launch creates parts and orders locally. The data directory is excluded from version control.

## First demonstration

Run one SQL statement at a time with **Ctrl+Enter**. The editor includes a primary key query.

```sql
SELECT id, name, category, stock FROM parts WHERE id = 8;
```

1. Open **Query plan**. The root separators guide the search to a leaf. The row count excludes comparisons against separator keys.
2. Enable **Force scan** and run the same SQL. The original sample has 12 parts and one matching ID. Both plans should return the ATmega328P. A scan examines all 12 rows.
3. Turn off Force scan. Choose **Join orders**, then Run SQL. The engine builds a hash table from orders and probes it once per matching part. Choose **Index join** to see an index nested loop instead. Compare **Range query** with **Selective range** to see how the number of matching keys affects the choice.
4. Open **Benchmark**. Choose a dataset size and run it. A separate worker constructs an in-memory relation with sequential keys. Both plans look up the same key. The worker alternates execution order, discards two warmup rounds and reports the median of seven measured runs per plan. Build time is separate. Results vary by machine. These numbers measure in-memory access, not storage throughput.
5. **Replay** shows one of the last 20 recorded results from this browser page. Selecting an entry never submits it again.

More examples are in [examples.sql](examples.sql). Copy just the statement, without SQL comments.

## Transactions and recovery

### Undo a change

Select A, click Begin, run the Update stock example and run Key lookup. The draft now contains 9 for part 8. Click Rollback and run Key lookup again. The saved value returns. Commit saves all successful changes in one transaction. A statement failure leaves earlier changes in the draft.

### Produce a two-session deadlock

Start with both sessions in auto-commit. Use the session selector above the editor. Select a table in Explorer to load its SELECT, then run it.

| Step | Session A | Session B |
| --- | --- | --- |
| 1 | Begin, read parts | |
| 2 | | Begin, read orders |
| 3 | Read orders. A waits for B. | |
| 4 | | Read parts. The cycle aborts B. |
| 5 | Retry the orders query and roll back. | |

Each explicit transaction takes exclusive table locks, including reads. It holds them until completion. A wait records the owner, and the second conflicting request detects the cycle. The latest requester is the victim. A blocked SQL statement requires a manual retry after release. The two teaching sessions are shared across browser tabs. Use one workbench window and end transactions before leaving.

### Recover a committed change

1. Close open transactions. Click Save checkpoint.
2. Begin, update a part and commit. The sequence number advances.
3. Restart the server without another checkpoint. Refresh the page and inspect Storage. The log should replay that commit.
4. For comparison, restart with an uncommitted draft. Draft data lives only in memory.

The journal stores length-prefixed JSON operations with a header checksum, a payload checksum and a completion marker. The server flushes an entire transaction before publishing it. A checkpoint writes a temporary snapshot, flushes it, replaces the catalog and rotates the log. Sequence numbers prevent duplicate replay. Incomplete trailing bytes are preserved in a separate file before truncation. Invalid full frames stop startup. This design targets process restarts. It has no guarantee against every power or device failure.

## Source map

| File | Responsibility |
| --- | --- |
| [server.mjs](server.mjs) | Local HTTP endpoint, static workbench, worker dispatch |
| [src/sql.mjs](src/sql.mjs) | Tokenization and parsing into a statement object |
| [src/table.mjs](src/table.mjs) | Type checking, projection, filters, scan selection, joins and sorting |
| [src/tree.mjs](src/tree.mjs) | B+ tree insertion, splitting, binary search and linked leaf traversal |
| [src/database.mjs](src/database.mjs) | Two sessions, locks, private table versions and recovery |
| [src/storage.mjs](src/storage.mjs) | Binary journal frames and the checkpoint file |
| [src/pager.mjs](src/pager.mjs) | Checksummed row directory and LRU page cache |
| [src/planner.mjs](src/planner.mjs) | Ordered key statistics and relative plan costs |
| [native/query.cpp](native/query.cpp) | Optional C++20 filtering, ordered joins, stable ordering and result IDs |
| [src/benchmark.mjs](src/benchmark.mjs) | Repeated timing in a separate worker |
| [web/app.js](web/app.js) | SQL editor, query plan, result history and activity log |

## Scope and tradeoffs

- Create tables with an INT PRIMARY KEY first. Other fields are TEXT or safe integers. Names are case insensitive. Quote text with single quotes. Double a quote inside a string.
- SELECT supports projection, COUNT(*), a single comparison, ORDER BY, LIMIT and one inner JOIN USING. Only the key may share a name across joined tables. WHERE filters the left input. The UI caps output at 500 rows and joins are bounded to 100,000 matches.
- UPDATE changes one non-key field. Both UPDATE and DELETE require WHERE. There are no NULL values, foreign keys, subqueries, user accounts or general SQL compatibility.
- The planner uses a binary search of sorted keys to estimate matching ranges. Its index score is tree descent cost plus 1.5 units per candidate versus one unit per scanned row. These are heuristics. Keys and indexes live in RAM. A write builds a new version of its table and index, so frequent large writes are costly.
- ADB2 snapshots store a header, row payloads and a directory of primary keys, offsets, lengths and checksums. Reads pass through 16 frames of 4 KiB with least recently used eviction. One row can span several pages. A cache miss measures a file read, which the operating system may satisfy from RAM. Changed tables stay in memory until checkpoint. Legacy AWL1 snapshots are readable and convert at the next checkpoint. Back up both files before upgrading. Older versions cannot open ADB2.
- This teaching system listens on localhost. It has no remote deployment or authentication. Never open the same files in multiple engine processes.
- The source distribution excludes private inventory files. To back up your own data, stop the server and copy the whole data folder together.

## Verification

```sh
node --test test/engine.test.mjs
node scripts/measure.mjs
```

The engine suite uses disposable folders and covers tree splits, failed writes, two-session conflicts, rollback, process exit, torn journal records, corruption, replay, old snapshots and eviction. In **Query plan**, drag the level slider to follow the selected branch. Check **Storage** to see resident page IDs from least to most recently used.

## Optional C++20 executor

Use GCC 12+ on PATH, set CXX to clang++ or set CXX to cl inside a Visual Studio developer terminal. On x64 Windows the build can also use standalone Clang and LLD. Set AURORA_LLVM to the folder containing clang.exe and lld.exe, or use the automatically detected MATLAB R2026b installation. This route generates a local import library for the Windows C runtime. The default JavaScript workbench requires no compiler.

```sh
node scripts/build-native.mjs
node --test test/native.test.mjs
```

After a successful build, refresh the workbench and choose **C++20** beside Query editor. The C++ process receives a statement snapshot on standard input, filters, joins through a sorted key index, sorts and limits matching row IDs. Node retains parsing, access paths, final projection, transactions and storage. The native input limit is 32 MiB of encoded text per request and four million cells per relation. Process startup and serialization are included in the displayed native query time. The benchmark always uses JavaScript. The [CI workflow](.github/workflows/engine.yml) builds and checks both implementations on Ubuntu when GitHub Actions is available.

## Further work

Incremental index maintenance, concurrent readers and row-level locking would reduce write and concurrency costs. This project was developed with AI coding assistance.
