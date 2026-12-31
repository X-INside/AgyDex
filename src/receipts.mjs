import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {setTimeout as pause} from 'node:timers/promises';
import {uuid} from './quota.mjs';

// Explicit local CLI only. No transcript is opened by the MCP server.
// agy can combine notifications in the planner's answer. Match the sender
// to the actual background tool registration in this exact conversation.
export function receiptReader(session) {
  if(!uuid.test(session)) throw Error('请指定 agy 会话 UUID。');
  const tasks=new Set(),sent=new Set();
  return record=>{
    if(typeof record?.content!=='string'||!Number.isSafeInteger(record.step_index)) return;
    const body=record.content.replaceAll('\r\n','\n');
    if(record.type==='GENERIC'&&record.source==='MODEL') {
      const start=/^(?:Created At: [^\n]*\n)?Tool is running as a background task with task id: ([a-f0-9-]+)\/(task-\d+)\nTask Description: Called tool "mcp_+(?:agydex_+(?:agydex_+)?|codex[-_]bridge_+bridge_+)codex_exec" with arguments /i.exec(body);
      if(start&&start[1]===session) tasks.add(start[2]);
      return;
    }
    if(record.type!=='SYSTEM_MESSAGE'||record.source!=='SYSTEM'||record.status!=='DONE') return;
    const notice=/^(?:[^\n]*\n\n)?<SYSTEM_MESSAGE>\n\[Message\] timestamp=(\S+) sender=([a-f0-9-]+)\/(task-\d+) priority=\w+ content=Task id "\2\/\3" finished with result:\n([\s\S]*)\n<\/SYSTEM_MESSAGE>\s*$/i.exec(body);
    if(!notice||notice[2]!==session||!tasks.has(notice[3])||sent.has(notice[3])) return;
    const [,at,,task,payload]=notice;
    let result=payload.replace(/^(?:A pre-tool hook changed the arguments of this tool call before it ran\.[^\n]*\n\n)?Duration: [^\n]+\n/,'');
    const trailer=result.lastIndexOf('\nLog: file:///');
    if(trailer>=0&&!result.slice(trailer+1).includes('\n')&&result.endsWith('/'+session+'/.system_generated/tasks/'+task+'.log'))
      result=result.slice(0,trailer);
    sent.add(task);
    return {task,step:record.step_index,at,result};
  };
}

// Some agy versions rewrite the last step in place. Re-read changed
// snapshots, streaming one line at a time, and deduplicate by task ID.
export async function* readReceipts(session,{follow=false,home=os.homedir(),signal}={}) {
  const parse=receiptReader(session);
  const file=path.join(home,'.gemini','antigravity-cli','brain',session,'.system_generated','logs','transcript.jsonl');
  let previous;
  do {
    signal?.throwIfAborted();
    try {
      const stat=fs.statSync(file);
      if(!stat.isFile()) throw Error();
      const version=[stat.ino,stat.size,stat.mtimeMs].join('/');
      if(previous!==version&&stat.size) {
        const stream=fs.createReadStream(file,{end:stat.size-1,encoding:'utf8'});
        const lines=createInterface({input:stream,crlfDelay:Infinity});
        try {
          for await(const line of lines) {
            let record;
            try {record=JSON.parse(line);} catch {continue;}
            const receipt=parse(record);
            if(receipt) yield receipt;
          }
        } finally {lines.close();stream.destroy();}
        previous=version;
      }
    } catch(e) {
      if(!follow||e.code!=='ENOENT') throw Error('无法读取该 agy 会话的本机通知记录。');
    }
    if(follow) await pause(500,undefined,{signal});
  } while(follow);
}
