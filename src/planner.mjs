// Selectivity estimates use the rank of a key in the ordered primary key
// distribution. Costs are relative units, not predicted milliseconds.
export function choose(table, q, forced) {
  const n=table.rows.length
  const w=q.where
  const eligible=w && w.field===table.columns[0].field && !['!=','<>'].includes(w.op)
  if (!eligible) return {indexed:false, estimate:n,reason:w?'No usable index on this comparison':'All rows requested'}
  const keys=table.keys
  let lo=0,hi=n
  while(lo<hi) {
    const mid=(lo+hi)>>>1
    if(keys[mid]<w.value) lo=mid+1
    else hi=mid
  }
  const equal=Number(keys[lo]===w.value)
  const estimate=({'=':equal,'<':lo,'<=':lo+equal,'>':n-lo-equal,'>=':n-lo})[w.op]
  const seek=Math.ceil(Math.log(n+1)/Math.log(table.index.limit+1))
  const indexCost=seek+estimate*1.5
  const indexed=!forced && (w.op==='=' || indexCost<n)
  const reason=forced?'Full scan requested':w.op==='='?'Unique key equality':
    indexed?'Selective key range':'Broad range favours sequential access'
  return {indexed,estimate,reason,indexCost,scanCost:n}
}
