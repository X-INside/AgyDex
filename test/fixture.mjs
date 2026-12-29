import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
let prompt='';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) prompt+=chunk;
const args=process.argv.slice(2);
const json=args.includes('--json');
const out=args.includes('-o')?args[args.indexOf('-o')+1]:null;
const thread=randomUUID();
// Real Codex prints the header and total only in plain mode; --json reports events on stdout.
if(json) process.stdout.write(JSON.stringify({type:'thread.started',thread_id:thread})+'\n');
else process.stderr.write('OpenAI Codex v0.180.0\n--------\nworkdir: sample\nsession id: '+thread+'\n--------\nuser\n'+prompt+'\n');
if(prompt==='wait') await new Promise(r=>setTimeout(r,20000));
if(prompt==='error') {
  process.stderr.write('ERROR: failed token=123456789\n');
  process.exitCode=1;
} else {
  const answer=prompt==='empty'?'':JSON.stringify({prompt,args,cwd:process.cwd()});
  if(json) {
    if(out) fs.writeFileSync(out,answer);
    process.stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:answer}})+'\n');
    process.stdout.write(JSON.stringify({type:'turn.completed',usage:{input_tokens:100,cached_input_tokens:74,output_tokens:22,reasoning_output_tokens:20}})+'\n');
  } else {
    process.stdout.write(answer);
    process.stderr.write('codex\ninternal-log\ntokens used\n12,345\n');
  }
}
