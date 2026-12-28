import {randomUUID} from 'node:crypto';
let prompt='';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) prompt+=chunk;
const args=process.argv.slice(2);
process.stderr.write('OpenAI Codex v0.180.0\n--------\nworkdir: sample\nsession id: '+randomUUID()+'\n--------\nuser\n'+prompt+'\n');
if(prompt==='wait') await new Promise(r=>setTimeout(r,20000));
if(prompt==='error') {
  process.stderr.write('ERROR: failed token=123456789\n');
  process.exitCode=1;
} else {
  process.stdout.write(prompt==='empty'?'':JSON.stringify({prompt,args,cwd:process.cwd()}));
  process.stderr.write('codex\ninternal-log\ntokens used\n12,345\n');
}
