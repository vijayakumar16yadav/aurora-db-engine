import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {crc32} from 'node:zlib'
import {Database} from '../src/database.mjs'
import {Tree} from '../src/tree.mjs'
import {parse} from '../src/sql.mjs'
import {BufferPool} from '../src/pager.mjs'

function lab(t) {
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'aurora-test-'))
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}))
  const db=new Database(folder)
  return {folder,db,run:(sql,id='A',force=false)=>db.run(id,sql,force)}
}

test('parser handles quotes and refuses trailing statements',()=>{
  assert.equal(parse("INSERT INTO t VALUES (1,'Vijay''s Board')").rows[0][1],"Vijay's Board")
  for(const bad of ['select * from a; delete from a','delete from a','update a set b=1','select * from t limit -3','create table t (a int)','select * from t where id=999999999999999999'])
    assert.throws(()=>parse(bad))
})
test('B+ tree splits and linked ranges, including missing boundary keys',()=>{
  const tree=new Tree(3)
  for(let i=0;i<257;i++) tree.insert([(i*103%257)*2])
  const keys=Array.from({length:257},(_,i)=>i*2)
  assert.throws(()=>tree.insert([18]),/Duplicate/)
  for (const target of [-1,0,55,76,300,512,513]) {
    for(const [op,cond] of Object.entries({'=':x=>x===target,'<':x=>x<target,'<=':x=>x<=target,'>':x=>x>target,'>=':x=>x>=target}))
      assert.deepEqual([...tree.range(op,target,[])].map(row=>row[0]),keys.filter(cond))
  }
})
test('invalid writes preserve old data and a valid pending edit',t=>{
  const {run}=lab(t)
  run('BEGIN')
  run('UPDATE parts SET stock=22 WHERE id=8')
  assert.throws(()=>run("INSERT INTO parts VALUES (14,'x','y',1),(1,'a','b',1)"),/Duplicate/)
  assert.throws(()=>run("UPDATE parts SET stock='text' WHERE id=8"),/requires/)
  assert.throws(()=>run('UPDATE parts SET id=0 WHERE id=8'))
  assert.deepEqual(run('SELECT stock FROM parts WHERE id=8').rows,[[22]])
  run('ROLLBACK')
  assert.deepEqual(run('SELECT stock FROM parts WHERE id=8').rows,[[3]])
  assert.deepEqual(run('SELECT COUNT(*) FROM parts').rows,[[12]])
})
test('selective range and broad range choose different operators',t=>{
  const {run}=lab(t)
  assert.equal(run('SELECT * FROM parts WHERE id>=11').decision.indexed,true)
  assert.equal(run('SELECT * FROM parts WHERE id>=1').decision.indexed,false)
  for (const op of ['=','>=','>','<','<=','<>']) {
    const sql='SELECT * FROM parts WHERE id '+op+' 10 ORDER BY id DESC LIMIT 4'
    assert.deepEqual(run(sql).rows,run(sql,'A',true).rows)
  }
  assert.equal(run('EXPLAIN SELECT * FROM parts WHERE id=1').rows,undefined)
})
test('index probes and hash joins return the same order details',t=>{
  const {run}=lab(t)
  const sql='SELECT order_id,name FROM orders JOIN parts USING (id) WHERE order_id=101'
  const a=run(sql), b=run(sql,'A',true)
  assert.ok(a.plan.includes('Index nested loop'))
  assert.ok(b.plan.includes('Hash join'))
  assert.deepEqual(a.rows,[[101,'ESP32']])
  assert.deepEqual(a.rows,b.rows)
  assert.equal(run('SELECT COUNT(*) FROM parts JOIN orders USING (id)').rows[0][0],4)
})
test('two writers take turns and never read a dirty value',t=>{
  const {run}=lab(t)
  run('BEGIN')
  run('UPDATE parts SET stock=0 WHERE id=1')
  assert.throws(()=>run('SELECT * FROM parts','B'),/locked/)
  run('COMMIT')
  assert.deepEqual(run('SELECT stock FROM parts WHERE id=1','B').rows,[[0]])
})
test('deadlock aborts latest requester and releases locks',t=>{
  const {run,db}=lab(t)
  run('BEGIN')
  run('BEGIN','B')
  run('SELECT * FROM parts')
  run('DELETE FROM orders WHERE order_id=101','B')
  assert.throws(()=>run('SELECT * FROM orders'),/locked/)
  assert.throws(()=>run('SELECT * FROM parts','B'),/Deadlock/)
  assert.equal(run('SELECT COUNT(*) FROM orders').rows[0][0],4)
  run('COMMIT')
  assert.equal(db.sessions.size,0)
})
test('persistent pages read across boundaries and evict old frames',t=>{
  const {run,db,folder}=lab(t)
  run('CREATE TABLE notes (id INT PRIMARY KEY, body TEXT)')
  const str='z'.repeat(4500)
  run('INSERT INTO notes VALUES '+Array.from({length:24},(_,i)=>"("+i+",'"+str+i+"')").join(','))
  run('CHECKPOINT')
  const point='SELECT body FROM notes WHERE id=17'
  const cold=run(point),warm=run(point)
  assert.deepEqual(cold.rows,[[str+17]])
  assert.ok(cold.io.reads>0 && warm.io.reads===0 && warm.io.hits>=2)
  run('SELECT COUNT(*) FROM notes')
  assert.ok(db.journal.pool.evictions>0)
  assert.equal(db.journal.pool.frames.size,16)
  assert.deepEqual(new Database(folder).run('A',point).rows,cold.rows)
  const pool=new BufferPool(db.journal.file,2)
  pool.page(0);pool.page(1);pool.page(0);pool.page(2)
  assert.deepEqual(pool.stats().ids,[0,2])
})
test('committed journal survives process exit, uncommitted draft disappears',t=>{
  const {folder}=lab(t)
  const program="import {Database} from './src/database.mjs';const db=new Database(process.argv[1]);"+
    "db.run('A','BEGIN');db.run('A','UPDATE parts SET stock=6 WHERE id=8');db.run('A','COMMIT');"+
    "db.run('A','BEGIN');db.run('A','UPDATE parts SET stock=0 WHERE id=8');process.exit(51)"
  const child=spawnSync(process.execPath,['--input-type=module','-e',program,folder],{encoding:'utf8'})
  assert.equal(child.status,51,child.error?.message??child.stderr)
  const recovered=new Database(folder)
  assert.equal(recovered.journal.replayed,1)
  assert.deepEqual(recovered.run('A','SELECT stock FROM parts WHERE id=8').rows,[[6]])
})
test('truncated append is isolated, older commits remain',t=>{
  const {db,run,folder}=lab(t)
  run('DELETE FROM parts WHERE id=8')
  run('DELETE FROM parts WHERE id=9')
  fs.truncateSync(db.journal.log,fs.statSync(db.journal.log).size-2)
  const reopened=new Database(folder)
  assert.deepEqual(reopened.run('A','SELECT id FROM parts WHERE id=9').rows,[[9]])
  assert.equal(reopened.run('A','SELECT COUNT(*) FROM parts').rows[0][0],11)
  assert.ok(reopened.journal.tornBytes>0)
})
test('journal replay skips entries included in a checkpoint',t=>{
  const {run,folder,db}=lab(t)
  run("INSERT INTO parts VALUES (90,'ESP','Board',1)")
  const log=fs.readFileSync(db.journal.log)
  run('CHECKPOINT')
  fs.writeFileSync(db.journal.log,log)
  assert.equal(new Database(folder).journal.replayed,0)
})
test('corrupt full WAL entry stops recovery',t=>{
  const {run,folder,db}=lab(t)
  run('DELETE FROM parts WHERE id=1')
  const log=fs.readFileSync(db.journal.log)
  log[20]^=1
  fs.writeFileSync(db.journal.log,log)
  assert.throws(()=>new Database(folder),/Corrupt/)
})
test('old AWL1 catalog upgrades after explicit checkpoint',t=>{
  const {folder,db}=lab(t)
  const buf=Buffer.alloc(4096)
  const payload=Buffer.from(JSON.stringify({seq:1,tables:[['demo',parse('create table demo (id int primary key)').columns,[[42]]]]}))
  buf.write('AWL1')
  buf.writeUInt32LE(payload.length,4)
  buf.writeUInt32LE(crc32(payload),8)
  buf.writeUInt32LE(crc32(buf.subarray(0,12)),12)
  payload.copy(buf,16)
  buf.write('DONE',16+payload.length)
  fs.writeFileSync(db.journal.file,buf)
  const old=new Database(folder)
  old.run('A','CHECKPOINT')
  assert.deepEqual(new Database(folder).run('A','SELECT * FROM demo').rows,[[42]])
})
