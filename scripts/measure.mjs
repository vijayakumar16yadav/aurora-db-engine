import {Worker} from 'node:worker_threads'
import {cpus} from 'node:os'
import {writeFileSync} from 'node:fs'
const samples=[]
for (const workerData of [10000,100000,1000000]) {
  const sample=await new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('../src/benchmark.mjs',import.meta.url),{workerData})
    worker.once('error',reject)
    worker.once('message',resolve)
    worker.once('exit',code=>{if(code) reject(Error('Worker failed'))})
  })
  console.log(sample)
  if(!sample.equal || sample.indexRows!==1 || sample.scanRows!==workerData)
    throw Error('The two access paths disagree')
  samples.push(sample)
}
const report=[
  '# Reproducible lookup benchmark','',
  [process.platform,process.arch,process.version,cpus()[0].model.trim()].join(' / '),'',
  'Run `node scripts/measure.mjs` to replace this report with results from your computer. Each size uses a new worker. The generator inserts integer IDs in ascending order. Both paths fetch the key at 87% of the ID range, alternating execution order over two warmups and seven measured pairs. Times are medians. All nine pairs must agree on the returned row.','',
  '| Rows | Tree levels | Build (ms) | Index (ms) | Scan (ms) | Rows examined, index / scan |',
  '| ---: | ---: | ---: | ---: | ---: | ---: |',
  ...samples.map(s=>[ '',s.size,s.depth,s.build.toFixed(2),s.indexMs.toFixed(5),s.scanMs.toFixed(5),s.indexRows+' / '+s.scanRows,'' ].join(' | ').trim()),'',
  'These are warm JavaScript execution times on generated in-memory tables. They exclude parsing, network and disk I/O. Build time includes data generation and index construction. Rows examined counts candidate rows, excluding tree key comparisons. A million-row lookup does not measure a million individual durable writes.',''
]
writeFileSync(new URL('../BENCHMARK.md',import.meta.url),report.join('\n'))
