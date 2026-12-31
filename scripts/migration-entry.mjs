// Bundled only in the migration ZIP. The original launcher's probe starts
// this process, then closes it before publishing the version it just probed.
import {spawn} from 'node:child_process';
import os from 'node:os';
import {once} from 'node:events';
import {legacyInstall,migrate} from '../src/migration.mjs';

const root=process.env.PLUGIN_ROOT;
if(process.argv[2]==='migrate-identity'){
  const install=legacyInstall(root,__dirname);
  if(install)migrate(install,Buffer.from(INSTALL_BYTES,'base64'),INSTALL_FILES,INSTALL_HASH)
    .catch(error=>{console.error(error.message);process.exitCode=1;});
}else{
  async function serve(){
    if(!process.argv[2]&&legacyInstall(root,__dirname)){
      // Keep the working directory short on Windows and outside the tree
      // being moved. A spawn failure must reject the candidate probe.
      const worker=spawn(process.execPath,[__filename,'migrate-identity'],{
        detached:true,windowsHide:true,stdio:'ignore',cwd:os.homedir(),
      });
      await once(worker,'spawn');
      worker.unref();
    }
    await import('../src/server.mjs');
  }
  serve().catch(error=>{console.error(error.message);process.exitCode=1;});
}
