import {applyDocumentTheme,applyHostStyleVariables} from '@modelcontextprotocol/ext-apps';

// Some hosts send a palette without a theme, or change the theme without
// sending replacement colors. Never carry light text into a light surface.
function backgroundTheme(background) {
  if(!background) return;
  const c=document.createElement('canvas').getContext('2d');
  c.fillStyle='transparent';
  c.fillStyle=background;
  c.fillRect(0,0,1,1);
  const [r,g,b,a]=c.getImageData(0,0,1,1).data;
  if(a) return .2126*r+.7152*g+.0722*b<128?'dark':'light';
}

export function appearance(preference=()=>null,signal) {
  const system=matchMedia('(prefers-color-scheme: dark)');
  const root=document.documentElement;
  const colors=new Set();
  let host;
  function apply() {
    const fixed=preference();
    applyDocumentTheme(fixed||host||(system.matches?'dark':'light'));
    root.toggleAttribute('data-host-colors',!fixed);
  }
  function theme(ctx) {
    const vars=ctx?.styles?.variables;
    const next=ctx?.theme||backgroundTheme(vars?.['--color-background-primary']);
    if(next&&next!==host) {
      for(const key of colors) root.style.removeProperty(key);
      colors.clear();
    }
    if(next) host=next;
    if(vars) {
      for(const key of Object.keys(vars)) if(key.startsWith('--color-')) colors.add(key);
      applyHostStyleVariables(vars);
    }
    apply();
  }
  system.addEventListener('change',apply,{signal});
  return {theme,apply};
}
