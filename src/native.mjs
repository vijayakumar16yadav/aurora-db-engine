import {spawnSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const exe=fileURLToPath(new URL(process.platform==='win32'?'../build/query.exe':'../build/query',import.meta.url))
export const nativeAvailable=()=>existsSync(exe)
const encode=v=>typeof v==='number'?'i'+v:'s'+Buffer.from(v,'utf16le').swap16().toString('hex')

// Hex-encoded big-endian UTF-16 preserves JS string order and whitespace.
function pack(rows,width) {
  return [rows.length+' '+width,...rows.map(r=>r.map(encode).join(' '))].join('\n')
}
export function nativeSelect({q,left,right,source,leftKey,rightKey,extras,sort,indices,fields,cap,path,decision,start}) {
  const a=Array.from(source), b=right?Array.from(right.rows):[]
  const head=[q.where?left.column(q.where.field):-1,q.where?.op??'=',encode(q.where?.value??0),
    leftKey??-1,rightKey??-1,sort??-1,Number(Boolean(q.desc)),q.count?0:cap]
  const input=[head.join(' '),pack(a,left.columns.length),pack(b,right?.columns.length??0)].join('\n')
  const child=spawnSync(exe,[],{input,encoding:'utf8',timeout:30000,windowsHide:true})
  if (child.error) throw child.error
  if (child.status!==0) throw Error(child.stderr || 'Native executor stopped. Check the 32 MiB input and 100,000 join limits.')
  const [n,...refs]=child.stdout.trim().split(/\r?\n/)
  const total=Number(n)
  if (!Number.isSafeInteger(total) || total<0 || refs.length!==(q.count?0:Math.min(total,cap)))
    throw Error('Invalid native result size')
  const rows=q.count?(cap?[[total]]:[]):refs.map(line=>{
    const [i,j]=line.split(' ').map(Number)
    const row=right?a[i].concat(extras.map(k=>b[j][k])):a[i]
    return indices.map(k=>row[k])
  })
  const plan=[decision.indexed?'B+ tree':'Sequential scan','C++20 executor']
  if (right) plan.push('Sorted index join')
  if (q.sort) plan.push('Stable sort')
  plan.push(q.count?'Count':'Project')
  return {rows,fields:q.count?['count(*)']:fields,total,scanned:a.length+b.length,path,decision,plan,ms:performance.now()-start}
}
