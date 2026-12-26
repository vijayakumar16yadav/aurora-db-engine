// Single-statement recursive descent parser. Literals are never evaluated as code.
export function parse(input) {
  const tokens = []
  const lex = /\s+|'(?:[^']|'')*'|[a-z_][a-z_0-9]*|-?\d+|>=|<=|<>|!=|[(),;*=<>]/iy
  for (let i = 0; i < input.length;) {
    lex.lastIndex = i
    const token = lex.exec(input)?.[0]
    if (!token) throw Error('Invalid token near character ' + (i + 1))
    i = lex.lastIndex
    if (token.trim()) tokens.push(token.startsWith("'") ? token : token.toLowerCase())
  }
  let pos = 0
  const take = t => tokens[pos] === t && (++pos > 0)
  const need = t => { if (!take(t)) throw Error('Expected ' + t + ' at token ' + (pos + 1)) }
  function name() {
    const s = tokens[pos++]
    if (!s || !/^[a-z_]\w{0,62}$/.test(s)) throw Error('Expected identifier')
    return s
  }
  function value() {
    const t = tokens[pos++]
    if (t?.startsWith("'")) return t.slice(1,-1).replaceAll("''","'")
    if (!t || !/^-?\d+$/.test(t) || !Number.isSafeInteger(Number(t))) throw Error('Expected safe integer or quoted text')
    return Number(t)
  }
  function list(item) {
    const items = [item()]
    while (take(',')) items.push(item())
    return items
  }
  function filter() {
    const field = name(), op = tokens[pos++]
    if (!['=','!=','<>','<','>','<=','>='].includes(op)) throw Error('Expected comparison')
    return {field, op, value: value()}
  }
  const explain = take('explain'), kind = name(), q = {kind,explain}
  if (explain && kind !== 'select') throw Error('EXPLAIN requires SELECT')
  switch(kind) {
    case 'begin': case 'commit': case 'rollback': case 'checkpoint': break
    case 'create':
      need('table')
      q.table = name()
      need('(')
      q.columns = list(() => {
        const field = name(), type = name()
        if (!['int','text'].includes(type)) throw Error('Use INT or TEXT')
        const key = take('primary')
        if (key) need('key')
        return {field,type,key}
      })
      need(')')
      if (!q.columns[0].key || q.columns[0].type !== 'int' || q.columns.slice(1).some(c=>c.key)
          || new Set(q.columns.map(c=>c.field)).size !== q.columns.length)
        throw Error('Use distinct columns with INT PRIMARY KEY first')
      break
    case 'insert':
      need('into')
      q.table = name()
      need('values')
      q.rows = list(() => { need('('); const row = list(value); need(')'); return row })
      break
    case 'select':
      if (take('count')) { need('('); need('*'); need(')'); q.count = true }
      else if (!take('*')) q.fields = list(name)
      need('from')
      q.table = name()
      if (take('join')) {
        q.join = name()
        need('using')
        need('(')
        q.using = name()
        need(')')
      }
      if (take('where')) q.where = filter()
      if (take('order')) { need('by'); q.sort = name(); q.desc = take('desc'); if (!q.desc) take('asc') }
      if (take('limit')) {
        q.limit = value()
        if (!Number.isInteger(q.limit) || q.limit < 0) throw Error('Use a nonnegative LIMIT')
      }
      break
    case 'update':
      q.table = name()
      need('set')
      q.target = name()
      need('=')
      q.value = value()
      need('where')
      q.where = filter()
      break
    case 'delete':
      need('from')
      q.table = name()
      need('where')
      q.where = filter()
      break
    default: throw Error('Unsupported statement: ' + kind)
  }
  take(';')
  if (pos !== tokens.length) throw Error('Unexpected input. Run one statement at a time.')
  return q
}
