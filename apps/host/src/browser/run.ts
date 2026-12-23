import {launchEdge,EdgeSessions} from './edge.js';
import {type Browser,type BrowserContext,type Locator,type Page,type Request} from 'playwright-core';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';
import {extname} from 'node:path';
import {
  browserActions,browserLimits,describeTarget,planExpectations,
  type BrowserAttempt,type BrowserExpectation,type BrowserTarget,type BrowserPreview,type BrowserPlan,type BrowserSteps
} from '@website-verification/contracts/browser';
import {containsSecret,sourceHash} from '../discovery/index.js';
import {evaluateCheck,resolveExpected} from './assertions.js';
import {mediaTypes,type PageFiles} from './build.js';
import {localReader} from './local.js';
import {previewPicks,viewport} from './picker.js';

const contentType:Record<string,string>={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'};
const policy=[
  "default-src 'none'","connect-src 'none'","script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'","img-src 'self' data:","font-src 'self' data:",
  "worker-src 'none'","object-src 'none'","frame-src 'none'","base-uri 'none'",
  "form-action 'none'","frame-ancestors 'none'"
].join('; ');

function locate(page:Page,t:BrowserTarget):Locator{
  switch(t.by) {
    case 'label':return page.getByLabel(t.name,{exact:true});
    case 'button':return page.getByRole('button',{name:t.name,exact:true});
    case 'testId':return page.getByTestId(t.name);
    case 'text':return page.getByText(t.name,{exact:true});
    case 'class':return page.locator('.'+t.name);
    case 'tag':return page.locator(t.name);
    case 'id':return page.locator('#'+t.name);
  }
}
async function element(page:Page,t:BrowserTarget){
  const all=locate(page,t);
  const locator=t.position?all.nth(t.position-1):all;
  if(await locator.count()!==1||!await locator.isVisible())return;
  return locator;
}
async function safeInput(locator:Locator){
  return locator.evaluate(el=>el instanceof HTMLTextAreaElement ||
    el instanceof HTMLInputElement && ['text','search','number','email','tel','url'].includes(el.type));
}
async function observe(page:Page,assertion:BrowserExpectation):Promise<string|undefined>{
  if(assertion.type==='count'){
    const count=await locate(page,assertion).filter({visible:true}).count();
    return count>0?String(count):undefined;
  }
  const locator=await element(page,assertion);
  if(!locator)return;
  if(assertion.type==='value')return await safeInput(locator)?locator.inputValue():undefined;
  if(assertion.type==='checked'){
    if(!await locator.evaluate(el=>el instanceof HTMLInputElement&&['checkbox','radio'].includes(el.type)))return;
    return String(await locator.isChecked());
  }
  return (await locator.innerText()).trim();
}

async function samplePage(page:Page,checks:BrowserExpectation[]){
  return Promise.all(checks.map(check=>observe(page,check)));
}

// Sample every condition over the same window, even if the first reading matches.
// Otherwise an unchanged field or a transient success message could pass too early.
async function settledPage(page:Page,checks:BrowserExpectation[],stop:AbortSignal){
  const end=performance.now()+1800;
  let values=await samplePage(page,checks);
  const repeats=checks.map(()=>0);
  while(performance.now()<end){
    await delay(100,undefined,{signal:stop});
    const next=await samplePage(page,checks);
    next.forEach((value,i)=>{repeats[i]=value!==undefined&&value===values[i]?repeats[i]!+1:0;});
    values=next;
  }
  return values.map((value,i)=>({value,stable:repeats[i]!>=2}));
}

async function capture(page:Page){
  const image=await page.screenshot({type:'png',animations:'disabled',timeout:3300,
    mask:[page.locator('input[type="password"],input[type="file"]')]});
  if(!image.byteLength||image.byteLength>4*1024*1024)throw new Error();
  return image;
}

async function sensitivePreview(page:Page,sensitive:(s:string)=>boolean){
  if(sensitive(await page.locator('body').innerText()))return true;
  const values=await page.locator('input:not([type=password]):not([type=file]),textarea').evaluateAll(els=>
    els.slice(0,201).map(e=>(e as HTMLInputElement).value.slice(0,2001)));
  return values.length>200||values.some(v=>v.length>2000||sensitive(v));
}

export function invalidatePageRun(run:BrowserSession,reason:string){
  run.status='unknown';run.reason=reason;
  for(const check of run.checks??[]){
    check.status='unknown';check.reason=reason;
  }
}

// A load event can precede the first JSON response. Finish pending local reads
// before measuring the baseline or doing the next action. Wait through delivery
// to the page, not just until the host has read the last response byte.
function pageActivity(page:Page,stop:AbortSignal){
  const active=new Set<Request>();
  let last=0;
  const finish=(request:Request)=>{active.delete(request);last=performance.now()};
  page.on('request',request=>{active.add(request);last=performance.now()});
  page.on('requestfinished',finish);
  page.on('requestfailed',finish);
  return {
    busy:()=>active.size>0,
    async settle(){
      const start=performance.now();
      last=start;
      while(active.size||performance.now()-last<100){
        if(performance.now()-start>5500)throw new Error('LOCAL_SITE_UNAVAILABLE');
        await delay(50,undefined,{signal:stop});
      }
    }
  };
}

/**
 * Edge is offline for every plan. Only an authorized local plan gets a bounded
 * loopback reader. Static plans have no network fallback.
 */
export type BrowserSession=Omit<BrowserAttempt,'plan'>&{plan:BrowserSteps|BrowserPlan};
export async function performPageCheck<T extends BrowserSession>(
  base:T,files:PageFiles,signal:AbortSignal,hasKey:(value:string)=>boolean,sessions?:EdgeSessions
):Promise<{run:T;screenshot?:Buffer;preview?:BrowserPreview}>{
  const started=performance.now(),run=structuredClone(base),plan=run.plan;
  const local=plan.mode==='local';
  const site=local?new URL(plan.entry).origin:'https://jianshi-preview.invalid';
  const network=new AbortController(),pending=new Set<Promise<unknown>>();
  let issue='INCOMPLETE_PAGE';
  const deadline=AbortSignal.timeout(30000);
  const stop=AbortSignal.any([signal,deadline]);
  const previewKey='assertion' in plan?undefined:run.projectId+':'+run.snapshotId;
  let browser:Browser|undefined,context:BrowserContext|undefined,screenshot:Buffer|undefined,broken=false;
  const close=()=>{void browser?.close().catch(()=>{});};
  const reject=(reason:string)=>invalidatePageRun(run,reason);
  const checks='assertion' in plan?planExpectations(plan):[];
  const sensitive=(v?:string)=>!!v&&(containsSecret(v)||hasKey(v));
  let fault='PAGE_UNAVAILABLE';
  try {
    stop.throwIfAborted();
    browser=sessions?await sessions.acquire(previewKey):await launchEdge();
    stop.addEventListener('abort',close,{once:true});stop.throwIfAborted();
    run.browserVersion=browser.version();
    context=await browser.newContext({
      acceptDownloads:false,serviceWorkers:'block',offline:true,permissions:[],
      viewport,locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'
    });
    context.setDefaultTimeout(2600);
    const contentPolicy=local?policy.replace("connect-src 'none'","connect-src 'self'"):policy;
    const read=local?localReader(run,AbortSignal.any([stop,network.signal]),hasKey):undefined;
    await context.routeWebSocket(/.*/,ws=>{run.blocked++;broken=true;void ws.close();});
    await context.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url()),kind=request.resourceType();
      let body:string|Buffer|undefined,mime:string|undefined;
      if(read){
        const task=read(url,kind,request.method());
        pending.add(task);
        try{
          ({body,mime}=await task);
        }catch(e){
          const code=e instanceof Error?e.message:'';
          issue=code==='SENSITIVE_OBSERVATION'||code==='LOCAL_RESOURCE_BLOCKED'?code:'LOCAL_SITE_UNAVAILABLE';
          broken=true;
        }finally{pending.delete(task);}
      }else if(url.origin===site&&request.method()==='GET'){
        let path='';
        try{path=decodeURIComponent(url.pathname.slice(1));}catch{ /* rejected below */ }
        const ext=extname(path).toLowerCase();
        if(['document','script','stylesheet'].includes(kind))mime=contentType[ext];
        else if(plan.mode==='build'&&['image','font'].includes(kind))mime=mediaTypes[ext];
        if(mime)body=files.get(path);
      }
      if(body===undefined||!mime){
        run.blocked++;
        if(['script','document','xhr','fetch'].includes(kind)||(kind==='stylesheet'&&url.origin===site))broken=true;
        await route.abort('blockedbyclient').catch(()=>{});
        return;
      }
      await route.fulfill({body,status:200,headers:{
        'Content-Type':mime+(/^(image|font)\//.test(mime)?'':'; charset=utf-8'),
        'Content-Security-Policy':contentPolicy,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'
      }}).catch(()=>{broken=true;});
    });
    const page=await context.newPage();
    const activity=local?pageActivity(page,stop):undefined;
    const reading=()=>pending.size>0||activity?.busy();
    async function ready(){
      if(!activity)return;
      if(!broken){
        fault='LOCAL_SITE_UNAVAILABLE';
        await activity.settle();
      }
      if(broken||reading())throw new Error(issue);
    }
    context.on('page',extra=>{broken=true;void extra.close().catch(()=>{});});
    page.on('pageerror',()=>{broken=true;});
    page.on('dialog',dialog=>{broken=true;void dialog.dismiss().catch(()=>{});});
    page.on('download',download=>{broken=true;void download.cancel().catch(()=>{});});
    page.on('console',message=>{
      if(message.type()!=='error'||!message.text().includes('Content Security Policy'))return;
      run.blocked++;
      if(/(script-src|worker-src|connect-src|frame-src|form-action)/.test(message.text()))broken=true;
    });
    const url=local?plan.entry:site+'/'+plan.entry.split('/').map(encodeURIComponent).join('/');
    await page.goto(url,{waitUntil:'load',timeout:6500});
    if(new URL(page.url()).origin!==site)throw new Error();
    await ready();
    const needsBaseline=checks.some(check=>check.relation);
    const initial=needsBaseline?await settledPage(page,checks,stop):
      (await samplePage(page,checks)).map(value=>({value,stable:true}));
    const before=initial.map(({value,stable})=>
      stable&&value!==undefined&&value.length<=browserLimits.observation&&!sensitive(value)?value:undefined);
    if(before[0]!==undefined)run.before=before[0];
    run.checks=checks.map((check,i)=>{
      const {expected,issue}=resolveExpected(check,before[i]);
      return {before:before[i],expected,status:'unknown',reason:issue??'NOT_EVALUATED'};
    });
    const blocked=run.checks.find(c=>c.reason!=='NOT_EVALUATED');
    if(broken||reading()){reject(broken?issue:'LOCAL_SITE_UNAVAILABLE');return {run};}
    if(initial.some(({value})=>sensitive(value))){reject('SENSITIVE_OBSERVATION');return {run};}
    if(blocked){run.reason=blocked.reason;return {run};}
    for (const [i,step] of plan.actions.entries()) {
      stop.throwIfAborted();
      const entry:BrowserAttempt['evidence'][number]={
        step:i+1,description:browserActions[step.type]+' '+describeTarget(step),outcome:'unavailable'
      };
      run.evidence.push(entry);
      fault='TARGET_UNAVAILABLE';
      const target=locate(page,step);
      await (step.position?target.nth(step.position-1):target).waitFor({state:'visible'});
      const locator=await element(page,step);
      if(!locator)throw new Error();
      if(i===0&&needsBaseline){
        const current=await samplePage(page,checks);
        if(checks.some((check,n)=>check.relation&&before[n]!==current[n])){
          reject('BASELINE_UNAVAILABLE');
          return {run};
        }
      }
      fault='INPUT_UNAVAILABLE';
      if(step.type==='click') {
        if(await locator.evaluate(el=>el instanceof HTMLInputElement&&['file','password'].includes(el.type)))throw new Error();
        await locator.click();
      } else {
        if(!await safeInput(locator))throw new Error();
        if(step.type==='enter')await locator.press('Enter');
        else if(step.type==='fill')await locator.fill(step.value);
      }
      if(new URL(page.url()).origin!==site)throw new Error();
      entry.outcome='completed';
      await ready();
    }
    fault='TARGET_UNAVAILABLE';
    if(!('assertion' in plan)){
      fault='PREVIEW_UNAVAILABLE';
      await delay(500,undefined,{signal:stop});
      if(broken||reading()){reject(broken?issue:'LOCAL_SITE_UNAVAILABLE');return {run};}
      fault='SENSITIVE_OBSERVATION';
      if(await sensitivePreview(page,sensitive))throw new Error();
      fault='PREVIEW_UNAVAILABLE';
      const scan=()=>previewPicks(page,t=>element(page,t),sensitive);
      const targets=await scan();
      const image=await capture(page);
      if(JSON.stringify(targets)!==JSON.stringify(await scan()))throw new Error();
      fault='SENSITIVE_OBSERVATION';
      if(await sensitivePreview(page,sensitive))throw new Error();
      if(broken||reading()){reject(broken?issue:'LOCAL_SITE_UNAVAILABLE');return {run};}
      run.reason='PREVIEW_READY';
      return {run,preview:{...viewport,targets,image:'data:image/png;base64,'+image.toString('base64'),applied:plan.actions.length}};
    }
    const final=await settledPage(page,checks,stop);
    fault='SENSITIVE_OBSERVATION';
    if(final.some(({value})=>sensitive(value))||sensitive(await page.locator('body').innerText()))throw new Error();
    const baselines=run.checks;
    run.checks=checks.map((check,i)=>{
      const {value,stable}=final[i]!;
      if(value!==undefined&&(!stable||value.length>browserLimits.observation)){
        return {...baselines[i]!,status:'unknown',reason:'INVALID_OBSERVATION'};
      }
      return evaluateCheck(check,before[i],value);
    });
    if(run.checks[0]!.observed!==undefined)run.observed=run.checks[0]!.observed;
    if(!run.checks.some(c=>c.observed!==undefined)){
      run.reason=run.checks[0]!.reason;
      return {run};
    }
    fault='SCREENSHOT_MISSING';
    const image=await capture(page);
    fault='INVALID_OBSERVATION';
    const confirmed=await samplePage(page,checks);
    if(confirmed.some(sensitive)||sensitive(await page.locator('body').innerText()))reject('SENSITIVE_OBSERVATION');
    else if(broken||reading())reject(broken?issue:'LOCAL_SITE_UNAVAILABLE');
    else if(confirmed.some((value,i)=>value!==final[i]!.value))reject('INVALID_OBSERVATION');
    else {
      screenshot=image;run.screenshotHash=sourceHash(image);
      // Report partial mismatches per item, but never certify an incomplete set.
      const decisive=run.checks.find(c=>c.status==='unknown')??run.checks.find(c=>c.status==='fail')??run.checks[0]!;
      run.status=decisive.status;
      run.reason=decisive.reason;
    }
  } catch {
    reject(broken?issue:fault);
  } finally {
    stop.removeEventListener('abort',close);
    network.abort();
    if(sessions&&browser){
      const released=await sessions.release(browser,context,!stop.aborted&&run.reason==='PREVIEW_READY');
      if(!released&&run.reason==='PREVIEW_READY')reject('PREVIEW_UNAVAILABLE');
      else if(!released&&run.status!=='unknown')reject('PAGE_UNAVAILABLE');
    }else await browser?.close().catch(()=>{});
    await Promise.allSettled(pending);
    if(local){
      run.manifest.sort((a,b)=>a.path.localeCompare(b.path)||a.hash.localeCompare(b.hash));
      run.sourceHash=sourceHash(JSON.stringify(run.manifest));
      if(broken)reject(issue);
    }
    if(stop.aborted)reject(signal.aborted?'CANCELLED':'TIMEOUT');
    run.elapsedMs=Math.round(performance.now()-started);
  }
  return {run,screenshot};
}
