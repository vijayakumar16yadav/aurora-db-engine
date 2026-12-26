// B+ tree. Internal separators are the first key of the right subtree.
// Leaves retain row references and a forward link for range scans.
function lower(keys, key, after = false) {
  let lo = 0, hi = keys.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (keys[mid] < key || (after && keys[mid] === key)) lo = mid + 1
    else hi = mid
  }
  return lo
}
const leaf = () => ({ keys: [], rows: [], next: null })

export class Tree {
  root = leaf()
  constructor(limit = 31) { this.limit = limit }
  insert(row) {
    const key = row[0]
    const put = node => {
      const i = lower(node.keys, key, !!node.children)
      if (node.rows) {
        if (node.keys[i] === key) throw Error('Duplicate primary key ' + key)
        node.keys.splice(i, 0, key)
        node.rows.splice(i, 0, row)
      } else {
        const split = put(node.children[i])
        if (!split) return
        node.keys.splice(i, 0, split.key)
        node.children.splice(i + 1, 0, split.right)
      }
      if (node.keys.length <= this.limit) return
      const mid = node.keys.length >>> 1
      if (node.rows) {
        const right = { keys: node.keys.splice(mid), rows: node.rows.splice(mid), next: node.next }
        node.next = right
        return { key: right.keys[0], right }
      }
      const right = { keys: node.keys.splice(mid + 1), children: node.children.splice(mid + 1) }
      return { key: node.keys.pop(), right }
    }
    const split = put(this.root)
    if (split) this.root = { keys: [split.key], children: [this.root, split.right] }
  }
  *range(op, value, path) {
    let node = this.root
    const fromFirst = op === '<' || op === '<='
    while (node.children) {
      const i = fromFirst ? 0 : lower(node.keys, value, true)
      path.push({keys: node.keys, branch: i,children:node.children.map(child=>({
        first:child.keys[0],last:child.keys.at(-1),leaf:!!child.rows
      }))})
      node = node.children[i]
    }
    path.push({keys: node.keys, target:value,op})
    let i = fromFirst ? 0 : lower(node.keys, value, op === '>')
    while (node) {
      for (; i < node.keys.length; i++) {
        const key = node.keys[i]
        if ((op === '=' || op === '<=') && key > value || op === '<' && key >= value) return
        yield node.rows[i]
        if (op === '=') return
      }
      i = 0
      node = node.next
    }
  }
}
