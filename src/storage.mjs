import fs from 'node:fs'
import path from 'node:path'
import { crc32 } from 'node:zlib'
import {openSnapshot,writeSnapshot,BLOCK} from './pager.mjs'

// Each journal frame is a whole committed transaction. The last four bytes
// distinguish a complete frame from a partial append after an interruption.
function frame(record) {
  const payload = Buffer.from(JSON.stringify(record))
  const header = Buffer.alloc(16)
  header.write('AWL1')
  header.writeUInt32LE(payload.length, 4)
  header.writeUInt32LE(crc32(payload), 8)
  header.writeUInt32LE(crc32(header.subarray(0, 12)), 12)
  return Buffer.concat([header, payload, Buffer.from('DONE')])
}

function unpack(bytes, offset) {
  const head = bytes.subarray(offset, offset + 16)
  if (head.length !== 16) return null
  if (head.toString('ascii',0,4) !== 'AWL1' || head.readUInt32LE(12) !== crc32(head.subarray(0,12)))
    throw Error('Invalid journal header at byte ' + offset)
  const end = offset + 16 + head.readUInt32LE(4)
  if (end + 4 > bytes.length) return null
  const payload = bytes.subarray(offset + 16,end)
  if (bytes.toString('ascii',end,end+4) !== 'DONE' || crc32(payload) !== head.readUInt32LE(8))
    throw Error('Corrupt journal entry at byte ' + offset)
  return {record: JSON.parse(payload.toString()), next: end+4}
}

export class Journal {
  seq = 0
  replayed = 0
  tornBytes = 0
  failed = false
  pages = 0
  constructor(dir) {
    fs.mkdirSync(dir, {recursive:true})
    this.log = path.join(dir,'changes.wal')
    this.file = path.join(dir,'catalog.adb')
  }
  load(restore, apply) {
    if (fs.existsSync(this.file)) {
      const snap=openSnapshot(this.file)
      if (snap) {
        restore(snap.tables)
        this.pool=snap.pool
        this.seq=snap.seq
        this.pages=snap.pool.size/BLOCK
      } else {
        const data=fs.readFileSync(this.file)
        const old=unpack(data,0)
        if (!old) throw Error('Incomplete checkpoint')
        restore(old.record.tables)
        this.seq=old.record.seq
        this.pages=data.length/BLOCK
      }
    }
    if (!fs.existsSync(this.log)) return
    const data = fs.readFileSync(this.log)
    let offset = 0
    while (offset < data.length) {
      const entry = unpack(data,offset)
      if (!entry) {
        this.tornBytes = data.length - offset
        fs.writeFileSync(this.log+'.partial-'+Date.now(), data.subarray(offset), {flag:'wx'})
        fs.truncateSync(this.log,offset)
        break
      }
      const {seq, ops} = entry.record
      if (seq > this.seq) {
        if (seq !== this.seq+1) throw Error('Gap in journal sequence')
        apply(ops)
        this.seq = seq
        this.replayed++
      }
      offset = entry.next
    }
  }
  append(ops) {
    if (this.failed) throw Error('Journal unavailable. Restart to recover.')
    const bytes = frame({seq:this.seq+1,ops})
    try {
      fs.appendFileSync(this.log,bytes,{flush:true})
      this.seq++
    } catch (error) {
      this.failed = true
      throw Error('Commit outcome uncertain. Restart before continuing. ' + error.message)
    }
  }
  checkpoint(tables) {
    if (this.failed) throw Error('Restart to recover before checkpointing.')
    try {
      const snap=writeSnapshot(this.file,this.seq,tables)
      this.pool=snap.pool
      this.pages=snap.pool.size/BLOCK
      fs.writeFileSync(this.log,Buffer.alloc(0),{flush:true})
      return snap.tables
    } catch (e) {
      this.failed=true
      throw e
    }
  }
}
