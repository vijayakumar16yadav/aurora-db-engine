import fs from 'node:fs'
import {crc32} from 'node:zlib'

export const BLOCK = 4096
const MAGIC = 'ADB2'

// The active snapshot is immutable. Dirty data lives in a private table version
// until commit and in the journal until the next checkpoint.
export class BufferPool {
  frames = new Map()
  hits = 0
  reads = 0
  evictions = 0
  constructor(file, capacity = 16) {
    if (!Number.isInteger(capacity) || capacity < 1) throw Error('Invalid frame count')
    this.file = file
    this.capacity = capacity
    this.size = fs.statSync(file).size
    if (!this.size || this.size % BLOCK) throw Error('Invalid snapshot size')
  }
  page(id) {
    if (!Number.isSafeInteger(id) || id < 0 || id*BLOCK >= this.size) throw Error('Invalid page ID')
    let bytes = this.frames.get(id)
    if (bytes) {
      this.hits++
      this.frames.delete(id)
    } else {
      bytes = Buffer.alloc(BLOCK)
      const fd = fs.openSync(this.file,'r')
      try {
        if (fs.readSync(fd,bytes,0,BLOCK,id*BLOCK)!==BLOCK) throw Error('Short page read')
      } finally { fs.closeSync(fd) }
      this.reads++
      if (this.frames.size === this.capacity) {
        this.frames.delete(this.frames.keys().next().value)
        this.evictions++
      }
    }
    this.frames.set(id,bytes)
    return bytes
  }
  read(offset,size) {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 ||
        size < 0 || offset+size>this.size) throw Error('Invalid row location')
    const out=Buffer.alloc(size)
    for(let used=0;used<size;) {
      const pos=offset+used, at=pos%BLOCK, len=Math.min(size-used,BLOCK-at)
      this.page(Math.floor(pos/BLOCK)).copy(out,used,at,at+len)
      used+=len
    }
    return out
  }
  stats() {
    return {hits:this.hits,reads:this.reads,evictions:this.evictions,
            capacity:this.capacity,resident:this.frames.size,ids:[...this.frames.keys()]}
  }
}

class PageRows {
  constructor(pool,refs) {
    this.pool=pool
    this.refs=refs
    this.length=refs.length
  }
  fetch(ref) {
    const [key,offset,size,crc]=ref
    const bytes=this.pool.read(offset,size)
    if (crc32(bytes)!==crc) throw Error('Row checksum mismatch at byte '+offset)
    const row=JSON.parse(bytes.toString())
    if (!Array.isArray(row) || row[0]!==key) throw Error('Corrupt primary key reference')
    return row
  }
  *[Symbol.iterator]() { for(const ref of this.refs) yield this.fetch(ref) }
}

export function openSnapshot(file) {
  const pool=new BufferPool(file)
  const head=pool.page(0)
  if (head.toString('ascii',0,4)==='AWL1') return null
  if (head.toString('ascii',0,4)!==MAGIC || crc32(head.subarray(0,16))!==head.readUInt32LE(16))
    throw Error('Invalid snapshot header')
  const directory=pool.read(head.readUInt32LE(4),head.readUInt32LE(8))
  if (crc32(directory)!==head.readUInt32LE(12)) throw Error('Invalid snapshot directory')
  const {seq,tables}=JSON.parse(directory.toString())
  return {seq,pool,tables:tables.map(([name,cols,refs])=>[name,cols,new PageRows(pool,refs)])}
}

// Store offsets in the directory and materialize only rows requested by a scan or lookup.
export function writeSnapshot(file,seq,tables) {
  const tmp=file+'.next'
  const fd=fs.openSync(tmp,'w')
  let position=BLOCK
  function put(bytes,pos) {
    let sent=0
    while(sent<bytes.length) {
      const n=fs.writeSync(fd,bytes,sent,bytes.length-sent,pos+sent)
      if(!n) throw Error('Short checkpoint write')
      sent+=n
    }
  }
  try {
    const index=[]
    for (const [name,cols,rows] of tables) {
      const refs=[]
      for(const row of rows) {
        const bytes=Buffer.from(JSON.stringify(row))
        refs.push([row[0],position,bytes.length,crc32(bytes)])
        put(bytes,position)
        position+=bytes.length
      }
      index.push([name,cols,refs])
    }
    const directory=Buffer.from(JSON.stringify({seq,tables:index}))
    const head=Buffer.alloc(BLOCK)
    head.write(MAGIC)
    head.writeUInt32LE(position,4)
    head.writeUInt32LE(directory.length,8)
    head.writeUInt32LE(crc32(directory),12)
    head.writeUInt32LE(crc32(head.subarray(0,16)),16)
    put(directory,position)
    put(head,0)
    fs.ftruncateSync(fd,Math.ceil((position+directory.length)/BLOCK)*BLOCK)
    fs.fsyncSync(fd)
  } finally { fs.closeSync(fd) }
  const candidate=openSnapshot(tmp)
  for(const [,,rows] of candidate.tables) for(const ref of rows.refs) rows.fetch(ref)
  fs.renameSync(tmp,file)
  return openSnapshot(file)
}
