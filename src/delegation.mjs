// The whole prefix is editable. Never copy the host's skill or chat into a task.
export const blockedHeader='[AGYDEX_BLOCKED]';
export const defaultPromptPrefix=[
  '按本轮目标和边界执行，客观汇报结果、证据和局限。除非用户明确要求，否则不提供建议。决策留给主会话。',
  '未经授权不调参或重跑实验。按指定格式答复，适用时附关键代码或原始指标路径。勿泄露凭据。',
  '自行安排资源。结合任务需求、实际负载和共享限制判断能否安全并行，勿仅凭空闲数量判定受阻。',
  '遇到无法安全继续的异常，结束本轮，勿等待或反复重试。最终答复首行单写 '+blockedHeader+'，简报原因、进度和待决策项。资源受限时附可用情况。'
].join('\n');

export function formatPrefix(text) {
  return text.trim()?text.trimEnd()+'\n\n':'';
}

// A quoted example, a tool log or a progress update is not a terminal report.
export function isBlocked(message) {
  const first=message.indexOf('\n');
  return first>=0&&message.slice(0,first).trim()===blockedHeader&&!!message.slice(first+1).trim();
}
