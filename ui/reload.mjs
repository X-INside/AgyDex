// The host owns the iframe and its original srcdoc. Keep the initialized MCP
// connection and the host's document head, including its content security policy.
export function replaceDashboard(html,state) {
  const incoming=new DOMParser().parseFromString(html,'text/html');
  const panel=incoming.getElementById('dashboard');
  const source=panel?.querySelector('script');
  const style=document.getElementById('dashboardStyle');
  const css=incoming.getElementById('dashboardStyle')?.textContent;
  if(!css||!source?.textContent||source.hasAttribute('src')||incoming.scripts.length!==1||
    !panel.querySelector('#settings')) throw Error('Invalid dashboard');

  // Keep document.body alive for the host's resize observer.
  const previous=document.getElementById('dashboard'),previousCss=style.textContent;
  const script=document.createElement('script');
  script.nonce=previous.querySelector('script')?.nonce||'';
  script.textContent=source.textContent;
  source.remove();
  // Only the incoming bundle can acknowledge its version and successful boot.
  const handoff={...state,lifetime:new AbortController()};
  script.agydex=handoff;
  try {
    previous.replaceWith(panel);
    style.textContent=css;
    panel.append(script);
    if(!handoff.ready) throw Error('Dashboard did not start');
  } catch(error) {
    handoff.lifetime.abort();
    panel.replaceWith(previous);
    style.textContent=previousCss;
    throw error;
  } finally {
    delete script.agydex;
  }
}
