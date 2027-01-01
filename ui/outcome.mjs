// Older runtimes downgraded a successful CLI exit based on child commands.
// They can still own cards after a hot update. Keep their diagnostics intact.
export function taskStatus(status) {
  return status==='warning'||status==='command_failed'?'completed':status;
}

export const queueLabels={capacity:'等待空位',resource:'等待写入',effort:'等待档位',thread:'等待线程',starting:'即将启动'};
export function queueHint(reason) {
  switch(reason) {
    case 'resource':return '较早的任务正在占用相同的写入范围，释放后将自动继续。';
    case 'thread':return '正在等待要续接的 Codex 线程结束当前任务。';
    case 'effort':return '正在等待推理档位记录解锁。';
    case 'capacity':return '并发名额已用完，有空位后将自动启动。';
    default:return '正在调度任务。';
  }
}

export function routeLabel({route,lane}) {
  const text={new:'新建',resume:'续接',fork:'继承历史',recovered:'历史已失效，重新建立',ephemeral:'临时会话',custom:'自定义命令'}[route];
  if(!text) return '';
  return lane==null?text:(lane===0?'主线程':'并行线程 '+lane)+' · '+text;
}
