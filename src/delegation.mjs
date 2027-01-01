// The whole prefix is editable. Never copy the host's skill or chat into a task.
export const blockedHeader='[AGYDEX_BLOCKED]';
export const defaultPromptPrefix=[
  '按本轮目标和边界执行，客观汇报结果。除非用户明确要求，否则不提供建议。决策留给主会话。',
  '按指定格式答复，适用时附关键代码或原始指标路径。',
  '自行安排资源，除非主会话指定。',
  '遇到小问题自行修复，遇到需要汇报给用户的问题时结束本轮，答复首行单写 '+blockedHeader+'，简报原因、进度和待决策项。'
].join('\n');

export function formatPrefix(text) {
  return text.trim()?text.trimEnd()+'\n\n':'';
}

// A quoted example, a tool log or a progress update is not a terminal report.
export function isBlocked(message) {
  const first=message.indexOf('\n');
  return first>=0&&message.slice(0,first).trim()===blockedHeader&&!!message.slice(first+1).trim();
}
