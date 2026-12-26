import {Journal} from './storage.mjs'
import {Table} from './table.mjs'
import {parse} from './sql.mjs'

const initial = [
  'CREATE TABLE parts (id INT PRIMARY KEY, name TEXT, category TEXT, stock INT)',
  "INSERT INTO parts VALUES (1,'ESP32','Controller',12),(2,'DHT22','Sensor',4),(3,'NE555','Timer',30),(4,'LM358','Amplifier',17),(5,'STM32','Controller',8),(6,'MPU6050','Sensor',6),(7,'L293D','Driver',14),(8,'ATmega328P','Controller',3),(9,'HC-SR04','Sensor',22),(10,'OLED','Display',5),(11,'LM7805','Regulator',20),(12,'BMP280','Sensor',7)",
  'CREATE TABLE orders (order_id INT PRIMARY KEY, id INT, quantity INT)',
  'INSERT INTO orders VALUES (101,1,2),(102,6,1),(103,8,3),(104,1,4)'
]
const fresh = () => ({draft:new Map(),ops:[],locks:new Set(),wait:null})

export class Database {
  tables = new Map()
  sessions = new Map()
  events = []
  constructor(folder) {
    this.journal = new Journal(folder)
    this.journal.load(tables=>{
      for (const [name,cols,rows] of tables) this.tables.set(name,new Table(cols,rows))
    }, ops=>this.replay(ops))
    if (!this.journal.seq) {
      const ops = initial.map(parse)
      this.replay(ops)
      this.journal.append(ops)
      this.checkpoint()
    }
    this.log('System','Opened database · replayed ' + this.journal.replayed + ' commits')
    if (this.journal.tornBytes) this.log('System','Saved incomplete tail · ' + this.journal.tornBytes + ' bytes')
  }
  log(session,message) {
    this.events.unshift({session,message,time:new Date().toLocaleTimeString('en-GB')})
    if (this.events.length>60) this.events.pop()
  }
  replay(ops) {
    const tx = fresh()
    for (const op of ops) this.write(tx,op)
    for (const [name,t] of tx.draft) this.tables.set(name,t)
  }
  checkpoint() {
    const entries=this.journal.checkpoint([...this.tables].map(([name,t])=>[name,t.columns,t.rows]))
    this.tables=new Map(entries.map(([name,cols,rows])=>[name,new Table(cols,rows)]))
  }
  view(tx,name) {
    const t = tx.draft.get(name) ?? this.tables.get(name)
    if (!t) throw Error('Unknown table ' + name)
    return t
  }
  write(tx,q) {
    let table, count
    if (q.kind === 'create') {
      if (tx.draft.has(q.table)||this.tables.has(q.table)) throw Error('Table already exists')
      table = new Table(q.columns)
    } else {
      ;[table,count] = this.view(tx,q.table).change(q)
    }
    tx.draft.set(q.table,table)
    tx.ops.push(q)
    return {message: q.kind==='create' ? 'Created ' + q.table : count + ' row(s) affected'}
  }
  finish(id,tx,commit) {
    if (commit && tx.ops.length) {
      this.journal.append(tx.ops)
      for (const [name,t] of tx.draft) this.tables.set(name,t)
    }
    this.sessions.delete(id)
    for (const [key,other] of this.sessions) if (other.wait?.owner===id) {
      other.wait=null
      this.log(key,'Lock released · retry the blocked statement')
    }
  }
  // Two teaching sessions use strict exclusive table locks. A blocked statement
  // requires an explicit retry so it cannot silently modify data later.
  run(id,sql,scan=false,native=process.env.AURORA_NATIVE==='1') {
    if (this.journal.failed) throw Error('Restart the engine to resolve a journal error')
    const q = parse(sql)
    const active = this.sessions.get(id)
    const tx = active ?? fresh()
    const done = result => { this.log(id,result.message ?? result.plan.join(' → ')); return result }
    if (q.kind==='begin') {
      if (active) throw Error('Transaction already open')
      this.sessions.set(id,tx)
      return done({message:'Transaction started'})
    }
    if (q.kind==='commit' || q.kind==='rollback') {
      if (!active) throw Error('No transaction in this session')
      if (tx.wait && q.kind==='commit') throw Error('Resolve the lock wait or roll back')
      this.finish(id,tx,q.kind==='commit')
      return done({message:q.kind==='commit'?'Committed':'Rolled back'})
    }
    if (q.kind==='checkpoint') {
      if (this.sessions.size) throw Error('Close both transactions first')
      this.checkpoint()
      return done({message:'Checkpoint saved · ' + this.journal.pages + ' blocks'})
    }
    if (tx.wait) throw Error('Waiting for session ' + tx.wait.owner + '. Roll back to cancel.')
    const needed = [q.table,...(q.join?[q.join]:[])]
    for (const [owner,other] of this.sessions) {
      if (owner===id) continue
      const table = needed.find(n=>other.locks.has(n))
      if (!table) continue
      if (other.wait?.owner===id) {
        this.finish(id,tx,false)
        this.log(id,'Deadlock · rolled back ' + id + ' and released its locks')
        throw Error('Deadlock detected. Session ' + id + ' rolled back. Retry in ' + owner + '.')
      }
      if (active) tx.wait={owner,table}
      this.log(id,'Blocked on '+ table + ' by ' + owner)
      throw Error('Table ' + table + ' locked by ' + owner + '. Retry after release.')
    }
    for (const n of needed) tx.locks.add(n)
    if (q.kind==='select') {
      const pool=this.journal.pool
      const before=pool?.stats()
      const result=this.view(tx,q.table).select(q,scan,q.join?this.view(tx,q.join):null,native)
      result.executor=native?'C++20':'JavaScript'
      if (pool) result.io={reads:pool.reads-before.reads,hits:pool.hits-before.hits}
      return done(result)
    }
    const result = this.write(tx,q)
    if (!active) this.finish(id,tx,true)
    else result.message += ' · pending'
    return done(result)
  }
  state(id) {
    const tables = new Map(this.tables)
    for (const [name,t] of this.sessions.get(id)?.draft ?? []) tables.set(name,t)
    return {
      tables:[...tables].map(([name,t])=>({name,columns:t.columns,count:t.rows.length})),
      sessions:[...this.sessions].map(([name,t])=>({name,locks:[...t.locks],wait:t.wait,pending:t.ops.length})),
      events:this.events, seq:this.journal.seq, pages:this.journal.pages, replayed:this.journal.replayed,
      pool:this.journal.pool?.stats()
    }
  }
}
