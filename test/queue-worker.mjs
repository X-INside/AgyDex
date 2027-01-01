// CLI fixture for the built server. A real subprocess reads the value before
// blocking so an accidental overlap produces a deterministic lost update.
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {defaultPromptPrefix,formatPrefix} from '../src/delegation.mjs';
const brief=formatPrefix(defaultPromptPrefix);

let input='';
for await(const s of process.stdin.setEncoding('utf8')) input+=s;
const {name,gate,tail,codes=[],increment=false,progress=false}=JSON.parse(input.startsWith(brief)?input.slice(brief.length):input);
const out=event=>console.log(JSON.stringify(event));
async function wait(gate) {
  if(!gate) return;
  const end=Date.now()+10000;
  while(!fs.existsSync(gate+'.open')){
    if(Date.now()>end) throw Error('test gate timeout');
    await sleep(12);
  }
}
const argv=process.argv.slice(2);
const thread=argv.includes('resume')?argv[argv.indexOf('resume')+1]:randomUUID();
out({type:'thread.started',thread_id:thread});
out({type:'turn.started'});
if(progress) {
  out({type:'item.completed',item:{type:'agent_message',phase:'commentary',id:'note',text:'我正在调用 Wolfram 工具核对计算。'}});
  const tool={type:'mcp_tool_call',id:'w',server:'wolfram',tool:'private-tool',arguments:{value:'private-input'}};
  out({type:'item.started',item:tool});
  out({type:'item.updated',item:{...tool,progress:'private-progress'}});
  out({type:'item.completed',item:{...tool,result:{content:[{text:'private-output'}]}}});
  out({type:'item.completed',item:{type:'reasoning',text:'private-detail'}});
  out({type:'item.started',item:{type:'command_execution',id:'0',command:'private command'}});
}
const value=increment?Number(fs.readFileSync('counter','utf8')):null;
fs.writeFileSync(name+'.started',JSON.stringify({value,pid:process.pid,argv,thread}),{flag:'wx'});
await wait(gate);
if(increment) fs.writeFileSync('counter',String(value+1));
for(const [i,code] of codes.entries()){
  const item={id:String(i),type:'command_execution',command:'private command'};
  out({type:'item.started',item});
  out({type:'item.completed',item:{...item,exit_code:code}});
}
out({type:'item.completed',item:{type:'agent_message',phase:'final_answer',text:'answer '+name}});
out({type:'turn.completed',usage:{input_tokens:2,output_tokens:3}});
await wait(tail);
fs.writeFileSync(name+'.closed','');
