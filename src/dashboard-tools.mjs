// The webview and both startup checks use the same names as the MCP server.
export const dashboardTools=Object.freeze({
  open:'open_agydex',
  stats:'agydex_stats',
  settings:'agydex_settings',
  alias:'agydex_alias',
  switch:'agydex_switch',
  update:'agydex_update',
});

export function requiredTools(withUI){
  const {open,stats,settings,alias,switch:toggle,update}=dashboardTools;
  const names=['codex_exec','codex_doctor',open,stats,settings,alias,toggle];
  if(withUI)names.push(update,'codex_card','codex_card_progress','codex_card_result');
  return names;
}
