// Round once, after summing the original token counts. Small output totals
// need extra places to stay readable in units of 100 million.
const normal=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:4});
const small=new Intl.NumberFormat('zh-CN',{maximumSignificantDigits:3});

export function tokenAmount(count) {
  if(count==null) return '—';
  return (count<1_000_000?small:normal).format(count/100_000_000);
}
