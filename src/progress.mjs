import {redact} from './redact.mjs';
import {digest} from './effort.mjs';

const maxBlocks=64,maxText=24000,maxParagraph=1800;
const tools=new Set(['command_execution','file_change']);

// This buffer belongs to one inline view, outside the usage record. Accept
// only messages explicitly published by the CLI as user-facing commentary.
// Phase-less text can be a final answer. Raw tool payloads stay out as well.
export function progressLog() {
  const blocks=[],messages=new Set(),files=new Set();
  let size=0,omitted=0;
  function add(block) {
    blocks.push(block);
    size+=block.text?.length??0;
    while(blocks.length>maxBlocks||size>maxText) {
      size-=blocks.shift().text?.length??0;
      omitted++;
    }
    return block;
  }
  function event(e,at,accepted) {
    if(e.type!=='item.completed'||!e.item) return false;
    const item=e.item;
    if(item.type==='agent_message'&&item.phase==='commentary'&&typeof item.text==='string') {
      if(item.id!=null&&messages.has(item.id)) return false;
      let text=redact(item.text.slice(0,maxParagraph+256))
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim();
      if(!text) return false;
      if(item.id!=null) {
        if(messages.size>=maxBlocks) messages.delete(messages.values().next().value);
        messages.add(item.id);
      }
      if(text.length>maxParagraph||item.text.length>maxParagraph+256) text=text.slice(0,maxParagraph)+'…';
      add({kind:'commentary',at,text});
      return true;
    }
    // Use the same completion deduplication as the command counters.
    if(!accepted||!tools.has(item.type)) return false;
    let block=blocks.at(-1);
    if(block?.kind!=='actions'||at-block.at>300000) {
      files.clear();
      block=add({kind:'actions',at,commands:0,failed:0,unknown:0,edits:0,files:0});
    }
    block.end=at;
    if(item.type==='command_execution') {
      block.commands++;
      if(!Number.isSafeInteger(item.exit_code)) block.unknown++;
      else if(item.exit_code!==0) block.failed++;
    } else if(item.type==='file_change') {
      if(item.status==='failed') {block.editFailed=true;return true;}
      block.edits++;
      const list=item.changes;
      if(!Array.isArray(list)||!list.length||list.length>512) block.files=null;
      if(block.files!=null) for(const change of list) {
        if(!change?.path||typeof change.path!=='string'||files.size>=512) {block.files=null;break;}
        files.add(digest(change.path));
        block.files=files.size;
      }
    }
    return true;
  }
  return {event,read:()=>({blocks:blocks.map(b=>({...b})),omitted})};
}

// Probe the actual child on a view refresh. The MCP server being responsive
// alone says nothing about whether its CLI child is still there.
export function cliHealth(child,probe=pid=>process.kill(pid,0)) {
  const checkedAt=Date.now();
  let state='unknown';
  if(child.exitCode!=null||child.signalCode!=null) state='exited';
  else if(child.pid) {
    try {probe(child.pid);state='alive';}
    catch(error) {if(error.code==='ESRCH') state='exited';}
  }
  return {state,checkedAt};
}
