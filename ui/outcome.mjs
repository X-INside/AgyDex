// Older runtimes downgraded a successful CLI exit based on child commands.
// They can still own cards after a hot update. Keep their diagnostics intact.
export function taskStatus(status) {
  return status==='warning'||status==='command_failed'?'completed':status;
}

export const queueLabels={capacity:'等待空位',resource:'等待写入',effort:'等待档位',thread:'等待线程',starting:'即将启动'};

export function routeLabel({route,lane}) {
  const text={new:'新建',resume:'续接',fork:'继承历史',recovered:'历史已失效，重新建立',ephemeral:'临时会话',custom:'自定义命令'}[route];
  if(!text) return '';
  return lane==null?text:(lane===0?'主线程':'并行线程 '+lane)+' · '+text;
}
