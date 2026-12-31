// One short instruction per thread. Never copy the host's skill or chat into a task.
export const blockedHeader='[AGYDEX_BLOCKED]';
export const brief='AgyDex 每轮以当前目标和边界为准。自行安排资源，未经授权不调参或重跑实验。遵守指定答复格式，适用时附关键代码或原始指标路径。'+
  '遇到无法安全继续的异常，结束本轮，勿等待或反复重试。最终答复首行单写 '+blockedHeader+'，简报原因、进度和待决策项。资源受限时附可用情况。勿泄露凭据。\n\n';

// A quoted example, a tool log or a progress update is not a terminal report.
export function isBlocked(message) {
  const first=message.indexOf('\n');
  return first>=0&&message.slice(0,first).trim()===blockedHeader&&!!message.slice(first+1).trim();
}
