import {showProgress} from './progress.mjs';

const tabs=[
  ['progress','进展','showProgress'],['steps','时间线','showSteps'],
  ['answer','结果','showResult'],['instruction','Prompt','showPrompt'],['facts','明细','showFacts']
];

// A conversation has one card per document. A dashboard can have several
// mounted at once, so all references (including aria-controls) are local.
export function taskTabs(group,panels,change,{prefix='',externalAnswer=false}={}) {
  const buttons=new Map();
  for(const [name,text,id] of tabs) {
    const panel=panels[name];
    if(!panel) continue;
    const button=document.createElement('button');
    button.type='button';
    button.id=prefix+id;
    button.textContent=text;
    panel.id=prefix+name;
    button.setAttribute('aria-controls',panel.id);
    button.onclick=()=>select(name,true);
    group.append(button);
    buttons.set(name,button);
  }
  function select(next,clicked=false) {
    for(const [name,button] of buttons) {
      button.setAttribute('aria-pressed',String(next===name));
      // Chat keeps a delivered reply visible beneath the other tabs.
      if(name!=='answer'||!externalAnswer) panels[name].hidden=name!==next;
    }
    change(next,clicked);
  }
  return select;
}

// Invalidate pending clipboard results when the user switches tabs, the
// host reuses a card or the dashboard closes a call.
export function copyControl(button,label,source) {
  let revision=0,timer;
  function reset() {
    revision++;
    clearTimeout(timer);
    label.textContent='复制';
  }
  button.onclick=async()=>{
    const node=source();
    if(!node||button.hidden) return;
    const turn=++revision;
    const current=()=>turn===revision&&node.isConnected&&node===source();
    clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(node.textContent);
      if(!current()) return;
      label.textContent='已复制';
    } catch {
      if(!current()) return;
      const range=document.createRange();
      range.selectNodeContents(node);
      const selection=getSelection();
      selection.removeAllRanges();selection.addRange(range);
      label.textContent='请按 Ctrl+C';
    }
    timer=setTimeout(reset,2500);
  };
  return reset;
}

export function progressStream(feed,latest) {
  function follow() {
    latest.hidden=feed.scrollHeight-feed.scrollTop-feed.clientHeight<12;
  }
  feed.onscroll=follow;
  latest.onclick=()=>{feed.scrollTop=feed.scrollHeight;follow();};
  return (row,hint)=>{
    showProgress(feed,row,hint);
    follow();
  };
}
