const $=id=>document.getElementById(id)
const node=(tag,text,cls)=>{
  const el=document.createElement(tag)
  if(text!=null) el.textContent=text
  if(cls) el.className=cls
  return el
}
function add(parent,tag,text,cls) {
  const el=node(tag,text,cls)
  parent.append(el)
  return el
}
const examples={
  'Key lookup':$('sql').value,
  'Low stock': 'SELECT name, stock FROM parts\nWHERE stock < 10 ORDER BY stock ASC;',
  'Range query':'SELECT * FROM parts WHERE id >= 7;',
  'Selective range':'SELECT * FROM parts WHERE id >= 11;',
  'Index join':'SELECT order_id, name FROM orders JOIN parts USING (id) WHERE order_id = 101;',
  'Join orders':'SELECT name, order_id, quantity\nFROM parts JOIN orders USING (id)\nORDER BY order_id;',
  'Count sensors':"SELECT COUNT(*) FROM parts WHERE category = 'Sensor';",
  'Update stock':'UPDATE parts SET stock = 9 WHERE id = 8;',
  'Explain lookup':'EXPLAIN SELECT * FROM parts WHERE id = 8;'
}
let session='A', busy=false
const history=[], drafts={A:$('sql').value,B:'SELECT * FROM orders;'}
function editor(text) {
  $('sql').value=text
  $('sql').scrollTop=0
  lines()
}
function lines(){
  $('numbers').textContent=$('sql').value.split('\n').map((_,i)=>i+1).join('\n')
}
$('sql').oninput=lines
$('sql').onscroll=()=>{$('numbers').scrollTop=$('sql').scrollTop}
for (const [title,sql] of Object.entries(examples))
  add($('samples'),'button',title).onclick=()=>editor(sql)
function tab(name) {
  document.querySelectorAll('.pane').forEach(el=>el.hidden=el.id!==name)
  document.querySelectorAll('.tab').forEach(el=>el.classList.toggle('active',el.dataset.tab===name))
}
document.querySelectorAll('.tab').forEach(el=>el.onclick=()=>tab(el.dataset.tab))
function notice(message='',err=false){
  $('notice').textContent=message
  $('notice').classList.toggle('error',err)
}
function showState(state) {
  for(const id of ['tables','locks','events','storage']) $(id).replaceChildren()
  for(const table of state.tables){
    const btn=add($('tables'),'button','▤  '+table.name)
    add(btn,'small',table.count.toLocaleString())
    btn.onclick=()=>editor('SELECT * FROM '+table.name+';')
    for(const c of table.columns){
      const col=add($('tables'),'div',c.field,'col')
      add(col,'span',(c.key?'PK · ':'')+c.type.toUpperCase())
    }
  }
  for(const id of ['A','B']) {
    const tx=state.sessions.find(item=>item.name===id)
    const el=add($('locks'),'div','Session '+id+'  ·  '+(tx?.wait?'Waiting':tx?'Open':'Auto-commit'),'session'+(session===id?' chosen':''))
    if(tx) add(el,'small',tx.pending+' pending · locks '+(tx.locks.join(', ')||'none'))
    if(tx?.wait) add(el,'small','Blocked by '+tx.wait.owner+' on '+tx.wait.table,'error')
  }
  for(const event of state.events) {
    const el=add($('events'),'div',null,'event')
    add(el,'small',event.time+'  /  '+event.session)
    add(el,'div',event.message)
  }
  for(const msg of ['Commit sequence  '+state.seq,'Checkpoint blocks  '+state.pages,'Replayed on startup  '+state.replayed])
    add($('storage'),'div',msg)
  const pool=state.pool
  if (pool) {
    add($('storage'),'strong','Page cache · '+pool.resident+' / '+pool.capacity)
    const frames=add($('storage'),'div',null,'frames')
    for(let i=0;i<pool.capacity;i++) {
      const id=pool.ids[i]
      const slot=add(frames,'span',id??'·',id===undefined?'empty':'occupied')
      slot.title=id===undefined?'Unused frame':'Page '+id+' · least to most recently used'
    }
    add($('storage'),'div',pool.hits+' hits · '+pool.reads+' reads')
    add($('storage'),'div',pool.evictions+' evictions')
  } else add($('storage'),'div','Save a checkpoint to enable paged reads.')
}
function render(result){
  const grid=$('result'), plan=$('plan')
  grid.replaceChildren()
  plan.replaceChildren()
  notice(result.message)
  if(result.plan) add(plan,'h3',result.plan.join('  →  '))
  else add(plan,'p','Run a SELECT to inspect its execution plan.')
  if(result.decision) {
    const d=result.decision
    add(plan,'p',d.reason+' · '+d.estimate.toLocaleString()+' estimated candidates')
    if(d.indexCost!==undefined) add(plan,'p','Estimated cost units · index '+d.indexCost+' / scan '+d.scanCost)
  }
  if(result.io && result.rows) add(plan,'p',result.io.reads+' file page reads · '+result.io.hits+' cache hits')
  if (result.rows) {
    const stats=add(grid,'div',null,'metric')
    add(stats,'strong',result.executor)
    for (const text of [result.rows.length+' shown',result.total+' matched',result.scanned+' examined',result.ms.toFixed(3)+' ms',result.plan[0]]) add(stats,'span',text)
    const table=add(grid,'table'), head=add(add(table,'thead'),'tr')
    result.fields.forEach(field=>add(head,'th',field))
    const body=add(table,'tbody')
    for(const row of result.rows) {
      const tr=add(body,'tr')
      row.forEach(v=>add(tr,'td',v))
    }
    if (!result.rows.length) add(grid,'p','No rows returned.')
    if (result.path.length) {
      add(plan,'p','First descent through the index. Range scans continue on linked leaves.')
      const route=add(plan,'section',null,'route')
      const slider=add(route,'input')
      slider.type='range'
      slider.min=1
      slider.max=result.path.length
      slider.value=result.path.length
      slider.setAttribute('aria-label','Index depth')
      const status=add(route,'span')
      const levels=add(route,'div')
      function draw() {
        status.textContent='Level '+slider.value+' of '+slider.max
        levels.replaceChildren()
        for (const [i,n] of result.path.slice(0,Number(slider.value)).entries()) {
          const level=add(levels,'div',null,'level')
          add(level,'small',n.branch===undefined?'Leaf keys':(i?'Internal node':'Root')+' · follow child '+(n.branch+1))
          const row=add(level,'div',null,'path')
          for(const key of n.keys) {
            const matched=n.op && ({'=':key===n.target,'<':key<n.target,'<=':key<=n.target,'>':key>n.target,'>=':key>=n.target})[n.op]
            add(row,'span',key,matched?'key hit':'key')
          }
          if(n.children){
            const branches=add(level,'div',null,'branches')
            n.children.forEach((c,j)=>{
              const box=add(branches,'div',null,j===n.branch?'branch picked':'branch')
              add(box,'small',c.leaf?'Leaf':'Node')
              add(box,'div',c.first+' … '+c.last)
            })
          }
        }
      }
      slider.oninput=draw
      draw()
    } else add(plan,'p','Rows are read in table order. A filter checks each candidate.')
    add(plan,'small',result.scanned+' rows examined · '+result.total+' matched')
  }
  tab(!result.rows && result.plan?'plan':'result')
}
function remember(sql,result) {
  history.unshift({sql,result,session})
  if(history.length>20)history.pop()
  $('past').replaceChildren()
  for (const record of history) {
    const button=add($('past'),'button',record.session+'  ·  '+record.sql.slice(0,100))
    button.onclick=()=>{
      render(record.result)
      notice('Recorded result from '+record.session+' · '+(record.result.message||record.sql.slice(0,100)))
    }
  }
}
function report(b) {
  const panel=$('timing')
  panel.replaceChildren()
  add(panel,'p','ID '+b.key+' · '+b.depth+' tree levels · '+b.build.toFixed(1)+' ms to build table and index')
  for(const [name,ms,rows] of [['B+ tree',b.indexMs,b.indexRows],['Full scan',b.scanMs,b.scanRows]]) {
    add(panel,'div',name+' · '+ms.toFixed(4)+' ms · '+rows.toLocaleString()+' rows examined')
    const meter=add(panel,'meter')
    meter.max=Math.max(b.scanMs,b.indexMs,0.001)
    meter.value=ms
  }
  add(panel,'strong',b.equal?'Identical result rows':'Results differ',b.equal?'ok':'error')
}
async function request(payload) {
  if (busy) return
  busy=true
  $('run').disabled=$('measure').disabled=true
  notice(payload.size?'Building a temporary table…':'')
  try {
    const response=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:session,native:$('executor').value==='cpp',...payload})})
    if (!response.ok) throw Error('HTTP '+response.status)
    const data=await response.json()
    $('cpp').disabled=!data.nativeAvailable
    $('online').textContent='●  Local'
    $('online').className='ok'
    showState(data.state)
    if (data.error) {notice(data.error,true);return}
    if (data.result) {
      render(data.result)
      remember(payload.sql,data.result)
    }
    if (data.bench) {notice();report(data.bench);tab('bench')}
  } catch (e) {
    $('online').textContent='Disconnected'
    $('online').className='error'
    notice(e.message+' · Check the VS Code terminal and refresh.',true)
  } finally {
    busy=false
    $('run').disabled=$('measure').disabled=false
  }
}
for(const id of ['A','B']) $(id.toLowerCase()).onclick=()=>{
  if(busy||session===id)return
  drafts[session]=$('sql').value
  session=id
  editor(drafts[id])
  for(const s of ['a','b']) $(s).classList.toggle('active',s===id.toLowerCase())
  $('result').replaceChildren(node('p','Run a query in session '+session+'.'))
  $('plan').replaceChildren()
  tab('result')
  request({})
}
$('run').onclick=()=>request({sql:$('sql').value,scan:$('scan').checked})
$('sql').onkeydown=e=>{if(e.ctrlKey&&e.key==='Enter'){e.preventDefault();$('run').click()}}
$('measure').onclick=()=>request({size:Number($('size').value)})
document.querySelectorAll('[data-sql]').forEach(btn=>btn.onclick=()=>request({sql:btn.dataset.sql}))
$('guide').onclick=()=>$('dialog').showModal()
$('close').onclick=()=>$('dialog').close()
lines()
request({sql:$('sql').value})
