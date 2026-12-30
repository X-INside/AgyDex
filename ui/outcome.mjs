// Shared by the live card, history reader and CLI handoff.
export function commandOutcome(stats) {
  if(stats?.failed&&!stats.succeeded&&!stats.unknown) return 'command_failed';
  if(stats?.failed||stats?.unknown) return 'warning';
  return 'completed';
}

export const commandLabels={command_failed:'命令失败',warning:'需核对'};
export const queueLabels={capacity:'等待空位',resource:'等待写入',effort:'等待档位',starting:'即将启动'};
