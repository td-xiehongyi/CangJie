// Some historical integration suites intentionally generate new reference
// receipts under docs/ and output/. Run them on a fresh copy of the working
// tree, including new source files, without writing to the original receipts.
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {closeSync,existsSync,lstatSync,mkdirSync,mkdtempSync,openSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {root} from './toolchain.mjs';

const mode=process.argv[2]??'--all';
if(!['--all','--node-only','--ui-only'].includes(mode)||process.argv.length>3)
  throw Error('Usage: npm run test:isolated -- [--all|--node-only|--ui-only]');
const base=resolve(root);
const npm=process.env.npm_execpath??join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
const cache=join(base,'.local-tools/npm-cache');
const pinnedK6='.local-tools/k6-v2.3.0-windows-amd64/k6.exe';
const files=execFileSync('git',['ls-files','-co','--exclude-standard','-z'],{cwd:base,encoding:'utf8',windowsHide:true})
  .split('\0').filter(p=>/^(?:(?:apps|docs|packages|samples|scripts|templates|tests|output\/t10-comparison)\/|(?:package(?:-lock)?\.json|playwright\.config\.ts|README\.md|main-version\.json|Start-(?:JianShi|CangJie)\.cmd)$)/.test(p))
  .filter(p=>!/(^|\/)(?:node_modules|\.git|\.local-data|\.env(?:\..*)?|\.npmrc)(\/|$)|\.(?:pem|key|pfx|sqlite3?|db)$/i.test(p));
if(existsSync(join(base,pinnedK6)))files.push(pinnedK6);
function checkedPath(name){
  let path=base;
  for(const part of name.split('/')){
    if(!part||part==='.'||part==='..'||/[\\:]/.test(part))throw Error('Unexpected path '+name);
    path=join(path,part);
    if(existsSync(path)&&lstatSync(path).isSymbolicLink())throw Error('Linked path '+name);
  }
  return path;
}
const parent=checkedPath('output/ui-refresh');
mkdirSync(parent,{recursive:true});
const dir=mkdtempSync(join(parent,'suite-'));
console.log('独立回归目录 '+dir);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const manifest={node:process.version,createdAt:new Date().toISOString(),mode,files:{},runs:[]};
function record(){writeFileSync(join(dir,'snapshot.json'),JSON.stringify(manifest,null,2)+'\n');}
for(const name of new Set(files.sort())){
  const path=checkedPath(name);
  if(!existsSync(path))continue; // a locally removed tracked file
  if(!lstatSync(path).isFile())throw Error('Unexpected source '+name);
  const bytes=readFileSync(path),target=join(dir,name);
  mkdirSync(dirname(target),{recursive:true});
  writeFileSync(target,bytes,{flag:'wx'});
  manifest.files[name]=hash(bytes);
}
manifest.sourceHash=hash(JSON.stringify(manifest.files));
record();
const env={...process.env,npm_config_offline:'true',CANGJIE_PACKAGE_NPM_CACHE:cache};
for(const key of Object.keys(env))if(/^(?:JIANSHI_|T9_|NODE_PATH$|NODE_OPTIONS$|OPENAI_|DEEPSEEK_)/i.test(key))delete env[key];
function run(name,args){
  const log=join(dir,name+'.log'),fd=openSync(log,'wx');
  const step={name,startedAt:new Date().toISOString()};
  manifest.runs.push(step);record();
  console.log('开始 '+name+'，日志 '+log);
  try{
    const r=spawnSync(process.execPath,args,{cwd:dir,windowsHide:true,stdio:['ignore',fd,fd],env});
    step.exitCode=r.status;step.signal=r.signal;
    if(r.error)throw r.error;
    if(r.status!==0){
      console.error(readFileSync(log,'utf8').split('\n').slice(-22).join('\n'));
      process.exitCode=r.status??1;
      return false;
    }
    return true;
  }finally{
    closeSync(fd);step.finishedAt=new Date().toISOString();record();
  }
}
if(run('install',[npm,'ci','--cache',cache,'--offline','--ignore-scripts','--no-audit','--no-fund'])){
  if(mode!=='--ui-only')run('all',['scripts/verify.mjs','all']);
  if(mode!=='--node-only')run('workbench',['scripts/verify.mjs','workbench']);
}
manifest.overwrittenInCopy=Object.entries(manifest.files).filter(([name,sha])=>{
  const path=join(dir,name);
  return !existsSync(path)||hash(readFileSync(path))!==sha;
}).map(([name])=>name);
record();
console.log('回归记录 '+join(dir,'snapshot.json'));
