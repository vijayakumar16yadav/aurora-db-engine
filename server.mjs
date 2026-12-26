import http from 'node:http'
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {Worker} from 'node:worker_threads'
import {Database} from './src/database.mjs'
import {nativeAvailable} from './src/native.mjs'

const address = '127.0.0.1:4317'
const files = new Map([['/',['index.html','text/html']],['/style.css',['style.css','text/css']],['/app.js',['app.js','text/javascript']]])
let db, busy=false
async function benchmark(size) {
  if (busy) throw Error('Benchmark already in progress')
  if (![10000,100000,1000000].includes(size)) throw Error('Choose a listed size')
  busy=true
  try {
    return await new Promise((resolve,reject)=>{
      const worker=new Worker(new URL('./src/benchmark.mjs',import.meta.url),{workerData:size})
      worker.once('message',resolve)
      worker.once('error',reject)
      worker.once('exit',code=>{if(code) reject(Error('Benchmark stopped'))})
    })
  } finally {busy=false}
}
const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'self'; object-src 'none'")
  res.setHeader('X-Content-Type-Options','nosniff')
  if (req.headers.host!==address || (req.headers.origin && req.headers.origin!=='http://'+address)) {
    res.writeHead(403).end()
    return
  }
  let id='A'
  function reply(data) {
    res.setHeader('Content-Type','application/json; charset=utf-8')
    res.end(JSON.stringify({...data,nativeAvailable:nativeAvailable(),state:db.state(id)}))
  }
  try {
    if(req.method==='GET' && files.has(req.url)){
      const [file,type]=files.get(req.url)
      const bytes=fs.readFileSync(new URL('./web/'+file,import.meta.url))
      res.setHeader('Content-Type',type+'; charset=utf-8')
      res.end(bytes)
      return
    }
    if(req.method!=='POST'||req.url!=='/api'||req.headers['content-type']!=='application/json'){
      res.writeHead(404).end()
      return
    }
    let body=''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body+=chunk
      if(body.length>65536) throw Error('Request too large')
    }
    const input=JSON.parse(body)
    id=input.id==='B'?'B':'A'
    if (input.size) return reply({bench:await benchmark(input.size)})
    if (input.sql) return reply({result:db.run(id,String(input.sql),input.scan===true,input.native===true)})
    reply({})
  } catch (error) {reply({error:error.message})}
})
server.on('error',e=>{
  console.error(e.code==='EADDRINUSE'?'Port already occupied. Check the running workbench at http://'+address:e.message)
  process.exitCode=1
})
// Acquire the single local port before opening any storage files.
server.listen(4317,'127.0.0.1',()=>{
  db = new Database(fileURLToPath(new URL('./data/',import.meta.url)))
  console.log('Aurora DB is ready at http://'+address)
  console.log('Committed sequence '+db.journal.seq+' | Replayed '+db.journal.replayed+' journal entries')
})
