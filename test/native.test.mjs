import test from 'node:test'
import {existsSync} from 'node:fs'
import assert from 'node:assert/strict'
import {Table} from '../src/table.mjs'
import {parse} from '../src/sql.mjs'
const built=existsSync(new URL(process.platform==='win32'?'../build/query.exe':'../build/query',import.meta.url))
const items=new Table(parse('CREATE TABLE items (id INT PRIMARY KEY, label TEXT, price INT)').columns,[
  [8,"ECE's kit",4],[2,'',16],[6,'ಕನ್ನಡ',4],[9,'Ω sensor',-3]
])
const orders=new Table(parse('CREATE TABLE orders (n INT PRIMARY KEY, id INT, qty INT)').columns,[
  [23,8,7],[2,8,3],[17,6,4],[45,99,8]
])
for(const sql of [
  'SELECT * FROM items',
  'SELECT * FROM items WHERE id=8',
  'SELECT * FROM items WHERE id=0',
  'SELECT label FROM items WHERE price>=4 ORDER BY price DESC LIMIT 2',
  "SELECT id FROM items WHERE label='ಕನ್ನಡ'",
  'SELECT * FROM items ORDER BY label',
  'SELECT COUNT(*) FROM items WHERE price<0',
  'SELECT label, qty FROM items JOIN orders USING (id) ORDER BY qty',
  'SELECT * FROM items WHERE id >= 8 LIMIT 0'
]) test(sql,{skip:built?false:'Build the optional native executor first'},()=>{
  const q=parse(sql)
  const right=q.join?orders:null
  const js=items.select(q,false,right)
  const native=items.select(q,false,right,true)
  assert.deepEqual(native.rows,js.rows)
  assert.deepEqual(native.fields,js.fields)
  assert.equal(native.total,js.total)
})
