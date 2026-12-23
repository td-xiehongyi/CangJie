import {sep} from 'node:path';
import {allowed,scopedSourceFiles} from '../discovery/access.js';
import type {SourceProject} from '../discovery/store.js';
import type {JointPlan} from '@website-verification/contracts/joint';
import {inspectProject,type ProjectProfile} from '../projects/inspect.js';
import {binary} from './gitea-service.js';
import {giteaSha} from './gitea-version.js';

export interface Target{sourceHash:string;files:string[];profile?:ProjectProfile}
export function sameSource(a:SourceProject,b:SourceProject){
  return a.id===b.id&&a.revision===b.revision&&a.directory===b.directory&&a.snapshot.id===b.snapshot.id&&
    a.scope&&a.scope.scopeHash===b.scope?.scopeHash;
}
export function requireScope(source:SourceProject,body:Record<string,unknown>){
  if(!source.scope||source.snapshot.root!==source.directory||source.revision!==body.expectedRevision||
    source.snapshot.id!==body.snapshotId||source.scope.scopeHash!==body.scopeHash)throw new Error('JOINT_SCOPE');
}
// The supplied demo client assembles a Bearer header at runtime. It is excluded
// from discovery. Only its reviewed, byte-identical file can qualify here.
const clientHashes=new Set([
  'daf95d21ffe5a641e4574e7b605ae6bcad76283e9edcc8a125f046f894c5e3e0', // CRLF
  '2575ee529e587a73c88aaaec9e244ed393d78de4eb5672912c57d2beab2e1cd8'  // LF
]);
export async function targetFor(source:SourceProject,plan:JointPlan):Promise<Target>{
  const {scope,snapshot,directory}=source;
  if(!scope||directory!==snapshot.root)throw new Error('JOINT_SCOPE');
  const visible=scopedSourceFiles(snapshot,scope);
  if(plan.site==='gitea'){
    if(!allowed(scope,'gitea.exe'))throw new Error('JOINT_SCOPE');
    await binary(directory);
    return {sourceHash:giteaSha,files:['gitea.exe']};
  }
  // The runtime makes a whole project copy. Never silently widen a partial scope.
  if(!scope.allowedPaths.includes('.')||scope.excludedPaths.length||!visible.some(f=>f.path==='verification.json'))
    throw new Error('JOINT_UNSUPPORTED');
  const profile=await inspectProject(directory).catch(()=>{throw new Error('JOINT_UNSUPPORTED');});
  const {mapping,manifest}=profile,reg=plan.site==='registration';
  if(!profile.supported||mapping.id!==plan.site+'-http'||manifest.start.argv[0]!=='src/server.ts'||
    profile.initialization?.argv[0]!=='src/seed.ts'||manifest.healthPath!=='/health'||
    mapping.auth.identityPath!==(reg?'/participant':'/me')||mapping.auth.loginPath!==(reg?'/sessions':'/login')||
    !mapping.queryCompleteness.query||!mapping.actorRefs.includes('owner')||!mapping.actorRefs.includes('other'))
    throw new Error('JOINT_UNSUPPORTED');
  const files=profile.files.map(file=>{
    const path=file.path.split(sep).join('/');
    if(!allowed(scope,path))throw new Error('JOINT_SCOPE');
    if(path==='src/public/app.js'&&clientHashes.has(file.hash))return path;
    if(!visible.some(f=>f.path===path&&f.hash===file.hash))throw new Error('JOINT_SCOPE');
    return path;
  });
  if(!files.includes('src/public/app.js')||!files.includes('src/ui.ts'))throw new Error('JOINT_UNSUPPORTED');
  return {files,profile,sourceHash:profile.sourceHash};
}
