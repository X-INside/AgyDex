import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {defaultPromptPrefix,formatPrefix} from '../src/delegation.mjs';
const brief=formatPrefix(defaultPromptPrefix);
let prompt='';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) prompt+=chunk;
const briefed=prompt.startsWith(brief);
if(briefed) prompt=prompt.slice(brief.length);
const args=process.argv.slice(2);
const json=args.includes('--json');
const out=args.includes('-o')?args[args.indexOf('-o')+1]:null;
const previous=args.includes('resume')?args[args.indexOf('resume')+1]:undefined;
const thread=previous??randomUUID();
if(previous&&['missing-thread','missing-after-start'].includes(prompt)) {
  if(prompt==='missing-after-start') console.log(JSON.stringify({type:'turn.started'}));
  console.error('Error: thread/resume: thread/resume failed: no rollout found for thread id '+previous+' (code -32600)');
  process.exit(1);
}
// Real Codex prints the header and total only in plain mode; --json reports events on stdout.
if(json) process.stdout.write(JSON.stringify({type:'thread.started',thread_id:thread})+'\n');
else process.stderr.write('OpenAI Codex v0.180.0\n--------\nworkdir: sample\nsession id: '+thread+'\n--------\nuser\n'+prompt+'\n');
if(prompt==='wait') {
  if(json) {
    const event={type:'item.updated',item:{type:'todo_list',items:[
      {text:'private plan',completed:true},{text:'private step',completed:false}]}};
    process.stdout.write(JSON.stringify(event)+'\n');
    process.stdout.write(JSON.stringify({type:'item.started',item:{id:'cmd1',type:'command_execution',
      command:'python private/unique_script.py --token private',aggregated_output:'private output'}})+'\n');
  }
  await new Promise(r=>setTimeout(r,20000));
}
if(prompt==='json-retry') console.log(JSON.stringify({type:'error',message:'temporary'}));
if(['early-reply','late-exit'].includes(prompt)) {
  // The test releases CLI shutdown only after receiving the final answer.
  const gate=prompt+'.release';
  const released=new Promise((resolve,reject)=>{
    const watcher=fs.watch('.',()=>{
      if(!fs.existsSync(gate)) return;
      clearTimeout(timer);
      watcher.close();
      resolve();
    });
    const timer=setTimeout(()=>{watcher.close();reject(Error('Reply did not precede exit'));},6000);
  });
  const answer=JSON.stringify({prompt,args,text:'完成 🧪\n第二行'});
  console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',phase:'commentary',text:'private'}}));
  console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',phase:'final_answer',text:answer}}));
  console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:previous?62:31,output_tokens:previous?22:11}}));
  await released;
  if(prompt==='late-exit') process.exitCode=9;
} else if(['blocked','blocked-exit','blocked-progress','blocked-quote'].includes(prompt)) {
  const report='[AGYDEX_BLOCKED]\r\n输入文件缺失，已完成检查。请确认路径。 token=hidden-value';
  const emit=(phase,text)=>console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',phase,text}}));
  if(prompt==='blocked-progress') {
    emit('commentary',report);
    emit('final_answer','已解决');
  } else emit('final_answer',prompt==='blocked-quote'?'示例\n'+report:report);
  console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:110,output_tokens:30}}));
  if(prompt==='blocked-exit') process.exitCode=2;
} else if(['no-phase','commentary','no-turn','failed-turn','empty-final','broken-stream','custom-json','broken-final'].includes(prompt)) {
  const phase=prompt==='no-phase'?undefined:prompt==='commentary'?'commentary':'final_answer';
  if(prompt==='broken-stream') console.log('{broken');
  if(prompt==='broken-final') console.log('{"type":"item.completed"');
  else console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',phase,text:prompt==='empty-final'?'':'candidate'}}));
  if(prompt==='failed-turn') console.log(JSON.stringify({type:'turn.failed',error:{message:'incomplete'}}));
  else if(prompt!=='no-turn') console.log(JSON.stringify({type:'turn.completed'}));
} else if(['json-only-secret','json-exit-zero','error-event-only'].includes(prompt)) {
  const message='model unavailable Bearer abc123 token=secret-value {"api_key":"private key"} '+prompt+'\ntool output: private';
  console.log(JSON.stringify(prompt==='error-event-only'?{type:'error',message}:
    {type:'turn.failed',error:{message,detail:'private'}}));
  if(prompt==='json-only-secret') process.exitCode=1;
} else if(prompt==='error') {
  process.stderr.write('ERROR: failed token=123456789\n');
  process.exitCode=1;
} else {
  const answer=prompt==='empty'?'':JSON.stringify({prompt,args,cwd:process.cwd(),briefed});
  if(json) {
    if(out) fs.writeFileSync(out,answer);
    process.stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:answer}})+'\n');
    process.stdout.write(JSON.stringify({type:'turn.completed',usage:{input_tokens:100,cached_input_tokens:74,output_tokens:22,reasoning_output_tokens:20}})+'\n');
  } else {
    process.stdout.write(answer);
    process.stderr.write('codex\ninternal-log\ntokens used\n12,345\n');
  }
}
