import os from 'node:os';
import path from 'node:path';

// The launcher, runtime and project registry must agree on one state tree.
export function userPaths(root=path.join(os.homedir(),'.gemini','config')){
  return {config:path.join(root,'agydex.json'),state:path.join(root,'agydex')};
}
