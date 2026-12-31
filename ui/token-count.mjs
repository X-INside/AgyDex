// Scale the sum once. Exact counts remain available in the detail view.
const number=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:4});
const wan=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2});

export function tokenAmount(count) {
  if(count==null) return {value:'—',unit:''};
  if(count>=100_000_000) return {value:number.format(count/100_000_000),unit:'亿'};
  if(count>=10_000) return {value:wan.format(count/10_000),unit:'万'};
  return {value:number.format(count),unit:''};
}
