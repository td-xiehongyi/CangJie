// The trusted supervisor owns exactly one pinned local Gitea web process.
// Losing the workbench IPC connection must also stop the temporary service.
import {spawn} from 'node:child_process';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {giteaSha} from './gitea-version.js';
if(!process.connected)throw new Error('JOINT_START');
const dir=process.cwd(),exe=resolve(dir,'..',giteaSha,'gitea.exe');
if(createHash('sha256').update(readFileSync(exe)).digest('hex')!==giteaSha)throw new Error('JOINT_BINARY');
const child=spawn(exe,['--work-path',dir,'--config',join(dir,'app.ini'),'web'],
  {cwd:dir,env:process.env,shell:false,stdio:'ignore',windowsHide:true});
let last=Date.now();
function stop(){if(child.exitCode===null)child.kill();}
const lease=setInterval(()=>{if(Date.now()-last>12000)stop();},1000);
process.on('message',m=>{if(m==='stop')stop();if(m==='live')last=Date.now();});
process.once('disconnect',stop);process.once('SIGTERM',stop);process.once('SIGINT',stop);
child.once('error',()=>{});
child.once('close',code=>{clearInterval(lease);process.exit(code??1);});
if(!process.connected)stop();
