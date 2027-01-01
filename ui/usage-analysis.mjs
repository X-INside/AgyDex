export const token=r=>r.tokens?r.tokens.input+r.tokens.output:r.total??null;

export function uncached(r) {
  const t=r.tokens;
  return t?.cached!=null&&t.cached<=t.input?t.input-t.cached:null;
}

// Shares use paired measurements. A total-only record can contribute to
// overall usage, but says nothing about the split or the cache.
export function summarize(rows) {
  let total=0,input=0,output=0,measured=0,split=0,elapsed=null;
  const cache={count:0,input:0,cached:0};
  for(const r of rows) {
    const n=token(r);
    if(n!=null) {total+=n;measured++;}
    if(r.end!=null) elapsed=(elapsed??0)+(r.end-r.start);
    if(!r.tokens) continue;
    split++;
    input+=r.tokens.input;
    output+=r.tokens.output;
    if(uncached(r)==null) continue;
    cache.count++;
    cache.input+=r.tokens.input;
    cache.cached+=r.tokens.cached;
  }
  return {calls:rows.length,total:measured?total:null,measured,split,
    input:split?input:null,output:split?output:null,elapsed,cache};
}

export function distribution(rows,byModel) {
  const groups=new Map();
  for(const r of rows) {
    const key=byModel?JSON.stringify([r.model,r.effort]):r.project;
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(r);
  }
  return [...groups.values()].map(group=>{
    const {project,model,effort}=group[0];
    return {name:byModel?model||'未知模型':project,effort:byModel?effort:null,...summarize(group)};
  }).sort((a,b)=>(b.total??-1)-(a.total??-1)||b.calls-a.calls||a.name.localeCompare(b.name));
}

export const mainCall=r=>!!r.session&&!r.caller&&r.mode==='exec';

// An input count may arrive after the prompt, or never arrive at all.
// Only compare estimates with CLI input from those same calls.
export function promptSummary(rows) {
  const lengths=[];
  let chars=0,prefixChars=0,paired=0,estimated=0,input=0;
  for(const r of rows) {
    const p=r.promptStats;
    if(!mainCall(r)||!p) continue;
    lengths.push(p.chars);
    chars+=p.chars;
    prefixChars+=p.prefixChars;
    if(r.tokens?.input>0) {
      paired++;
      estimated+=p.estimatedTokens;
      input+=r.tokens.input;
    }
  }
  const n=lengths.length;
  if(!n) return null;
  lengths.sort((a,b)=>a-b);
  const mid=Math.floor(n/2);
  const median=n%2?lengths[mid]:(lengths[mid-1]+lengths[mid])/2;
  return {chars,prefixChars,mean:Math.round(chars/n),median,max:lengths.at(-1),paired,estimated,input};
}
