import {Tree} from './tree.mjs'
import {choose} from './planner.mjs'
import {nativeSelect} from './native.mjs'

function compare(a,b) { return a < b ? -1 : a > b ? 1 : 0 }
function check(col,v) {
  if (col.type === 'int' ? !Number.isSafeInteger(v) : typeof v !== 'string')
    throw Error(col.field + ' requires ' + col.type.toUpperCase())
}

export class Table {
  constructor(columns, rows = []) {
    this.columns = columns
    this.rows = rows
    this.index = new Tree(rows.length > 128 ? 31 : 5)
    this.keys=[]
    for (const row of rows.refs ?? rows) {
      if (!rows.refs) {
        if (row.length !== columns.length) throw Error('Supply one value per column')
        columns.forEach((c,i)=>check(c,row[i]))
      }
      this.index.insert(row)
      this.keys.push(row[0])
    }
    this.keys.sort((a,b)=>a-b)
  }
  *lookup(op,value,path) {
    for (const ref of this.index.range(op,value,path))
      yield this.rows.refs ? this.rows.fetch(ref) : ref
  }
  column(name) {
    const i = this.columns.findIndex(c=>c.field===name)
    if (i < 0) throw Error('Unknown column ' + name)
    return i
  }
  predicate(where) {
    if (!where) return () => true
    const i = this.column(where.field)
    check(this.columns[i],where.value)
    const b = where.value
    return row => {
      const a = row[i]
      switch (where.op) {
        case '=': return a === b
        case '<': return a < b
        case '>': return a > b
        case '<=': return a <= b
        case '>=': return a >= b
        default: return a !== b
      }
    }
  }
  // Writes return a new relation. Failed validation leaves the old one intact.
  change(q) {
    const base=Array.isArray(this.rows)?this.rows:Array.from(this.rows)
    if (q.kind === 'insert') return [new Table(this.columns,base.concat(q.rows)),q.rows.length]
    const match = this.predicate(q.where)
    if (q.kind === 'delete') {
      const rows = base.filter(row=>!match(row))
      return [new Table(this.columns,rows),this.rows.length-rows.length]
    }
    const target = this.column(q.target)
    if (!target) throw Error('Primary keys cannot be updated')
    check(this.columns[target],q.value)
    let affected = 0
    const rows = base.map(row=>{
      if (!match(row)) return row
      affected++
      return row.with(target,q.value)
    })
    return [new Table(this.columns,rows), affected]
  }
  select(q,forceScan=false,right=null,native=false) {
    const start = performance.now()
    const match = this.predicate(q.where)
    const decision=choose(this,q,forceScan)
    const {indexed}=decision
    const path = []
    const plan = [indexed ? 'B+ tree ' + (q.where.op === '=' ? 'lookup' : 'range') : 'Sequential scan']
    const cols = [...this.columns]
    let leftKey, rightKey, extras, hash, probe=false
    if (right) {
      leftKey = this.column(q.using)
      rightKey = right.column(q.using)
      if (this.columns[leftKey].type !== right.columns[rightKey].type) throw Error('Join types differ')
      extras = right.columns.map((_,i)=>i).filter(i=>i!==rightKey)
      for (const i of extras) {
        if (cols.some(c=>c.field===right.columns[i].field)) throw Error('Only the join key may share a name')
        cols.push(right.columns[i])
      }
      probe=!forceScan && rightKey===0 && decision.estimate*2 < right.rows.length
      plan.push(native?'Ordered multimap join':probe?'Index nested loop':'Hash join')
    }
    function resolve(field) {
      const i = cols.findIndex(c=>c.field===field)
      if (i<0) throw Error('Unknown column ' + field)
      return i
    }
    const fields = q.fields ?? cols.map(c=>c.field)
    const indices = fields.map(resolve)
    const sort = q.sort ? resolve(q.sort) : null
    if (q.where && !indexed) plan.push('Filter')
    if (q.count && q.sort) throw Error('COUNT has no row ordering')
    if (q.sort) plan.push('Sort')
    plan.push(q.count ? 'Count' : 'Project')
    if (q.explain) return {plan,decision,message:'Estimated left candidates: '+decision.estimate+'. Query not executed.'}
    let scanned=0, total=0
    const result = []
    const cap = Math.min(500,q.limit ?? 500)
    const source = indexed ? this.lookup(q.where.op,q.where.value,path) : this.rows
    if(native) return nativeSelect({q,left:this,right,source,leftKey,rightKey,extras,sort,indices,fields,cap,path,decision,start})
    function collect(row) {
      total++
      if (!q.count && (sort!==null || result.length<cap)) result.push(row)
    }
    if (right && !probe) {
      hash = new Map()
      for (const row of right.rows) {
        scanned++
        if (!hash.has(row[rightKey])) hash.set(row[rightKey],[])
        hash.get(row[rightKey]).push(row)
      }
    }
    for (const row of source) {
      scanned++
      if (!match(row)) continue
      if (!right) collect(row)
      else for (const r of probe ? right.lookup('=',row[leftKey],[]) : hash.get(row[leftKey]) ?? []) {
        if (probe) scanned++
        if (total >= 100000) throw Error('Join exceeds 100,000 rows. Narrow the left filter.')
        collect(row.concat(extras.map(i=>r[i])))
      }
    }
    if (sort!==null) result.sort((a,b)=>compare(a[sort],b[sort])*(q.desc?-1:1))
    const rows = q.count ? (cap ? [[total]] : []) : result.slice(0,cap).map(row=>indices.map(i=>row[i]))
    return {plan,path,decision,scanned,total,rows,fields:q.count?['count(*)']:fields,ms:performance.now()-start}
  }
}
