import {parentPort,workerData} from 'node:worker_threads'
import {Table} from './table.mjs'
import {parse} from './sql.mjs'

// This isolated relation never touches the user's catalog.
const size=workerData
const started=performance.now()
const schema=parse('CREATE TABLE sample (id INT PRIMARY KEY, stock INT)')
const table=new Table(schema.columns, Array.from({length:size},(_,i)=>[i+1,(i*17)%101]))
const build=performance.now()-started
const q=parse('SELECT * FROM sample WHERE id = ' + Math.ceil(size*0.87))
const results=[[],[]]
let same=true
let indexed, scan
for(let round=0;round<9;round++) {
  for (const mode of round%2?[1,0]:[0,1]) {
    const data=table.select(q,Boolean(mode))
    if(mode) scan=data
    else indexed=data
    if(round>=2) results[mode].push(data.ms)
  }
  same = same && JSON.stringify(indexed.rows)===JSON.stringify(scan.rows) && indexed.rows[0]?.[0]===q.where.value
}
const median = values => values.sort((a,b)=>a-b)[3]
parentPort.postMessage({size,build,indexMs:median(results[0]),scanMs:median(results[1]),
  indexRows:indexed.scanned,scanRows:scan.scanned,depth:indexed.path.length,
  equal:same,key:q.where.value})
