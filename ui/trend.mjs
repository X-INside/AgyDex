const pad=n=>String(n).padStart(2,'0');

// Bucket by local calendar boundaries, including across DST and year changes.
// A day with calls but no counts is unknown, unlike a day with no calls.
export function trendBuckets(records,days,measure,now=new Date()) {
  if(!records.length) return [];
  const first=days?new Date(now.getFullYear(),now.getMonth(),now.getDate()-days+1):new Date(records.at(-1).start);
  const hourly=days===1;
  const monthly=!days&&now-first>31*86400000;
  const label=d=>{
    const month=d.getFullYear()+'/'+pad(d.getMonth()+1);
    const day=month+'/'+pad(d.getDate());
    if(hourly) return pad(4*Math.floor(d.getHours()/4))+':00';
    return monthly?month:day;
  };
  const groups=new Map();
  if(hourly) {
    for(let hour=0;hour<=now.getHours();hour+=4) groups.set(pad(hour)+':00',[]);
  } else {
    first.setHours(0,0,0,0);
    if(monthly) first.setDate(1);
    for(const d=new Date(first);d<=now;monthly?d.setMonth(d.getMonth()+1):d.setDate(d.getDate()+1)) {
      groups.set(label(d),[]);
    }
  }
  for(const r of records) groups.get(label(new Date(r.start)))?.push(r);
  return [...groups].map(([key,rows])=>{
    const values=rows.map(measure).filter(v=>v!=null);
    const value=rows.length&&!values.length?null:values.reduce((a,b)=>a+b,0);
    const tick=hourly?key.slice(0,2)+'时':monthly?key.slice(2):key.slice(5);
    return {key,tick,value,missing:rows.length-values.length,rows};
  });
}
