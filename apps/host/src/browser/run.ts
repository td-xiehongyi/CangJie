import {chromium,type Browser,type Locator,type Page} from 'playwright-core';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';
import {extname} from 'node:path';
import {
  browserActions,browserLimits,describeTarget,
  type BrowserAttempt,type BrowserExpectation,type BrowserTarget
} from '@website-verification/contracts/browser';
import {containsSecret,sourceHash} from '../discovery/index.js';

const site='https://jianshi-preview.invalid';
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

/**
 * No live origin or user profile. The browser sees just the preloaded UTF-8
 * files selected for this plan. A route can never fall back to real HTTP.
 */
export async function performPageCheck(
  base:BrowserAttempt,files:Map<string,string>,signal:AbortSignal,hasKey:(value:string)=>boolean
):Promise<{run:BrowserAttempt;screenshot?:Buffer}>{
  const started=performance.now(),run=structuredClone(base),plan=run.plan;
  const deadline=AbortSignal.timeout(30000);
  const stop=AbortSignal.any([signal,deadline]);
  let browser:Browser|undefined,screenshot:Buffer|undefined,broken=false;
  const close=()=>{void browser?.close().catch(()=>{});};
  const reject=(reason:string)=>{run.status='unknown';run.reason=reason;};
  const sensitive=(v?:string)=>!!v&&(containsSecret(v)||hasKey(v));
  let fault='PAGE_UNAVAILABLE';
  try {
    stop.throwIfAborted();
    browser=await chromium.launch({channel:'msedge',headless:true,chromiumSandbox:true,timeout:12000});
    stop.addEventListener('abort',close,{once:true});stop.throwIfAborted();
    run.browserVersion=browser.version();
    const context=await browser.newContext({
      acceptDownloads:false,serviceWorkers:'block',offline:true,permissions:[],
      viewport:{width:1100,height:760},locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'
    });
    context.setDefaultTimeout(2600);
    await context.routeWebSocket(/.*/,ws=>{run.blocked++;broken=true;void ws.close();});
    await context.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      let path='';
      try { path=decodeURIComponent(url.pathname.slice(1)); } catch { /* rejected below */ }
      const body=files.get(path);
      if(url.origin!==site||request.method()!=='GET'||body===undefined||!['document','script','stylesheet'].includes(request.resourceType())){
        run.blocked++;
        if(['script','document','xhr','fetch'].includes(request.resourceType()))broken=true;
        await route.abort('blockedbyclient').catch(()=>{});
        return;
      }
      await route.fulfill({body,status:200,headers:{
        'Content-Type':contentType[extname(path).toLowerCase()]+'; charset=utf-8',
        'Content-Security-Policy':policy,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'
      }}).catch(()=>{broken=true;});
    });
    const page=await context.newPage();
    context.on('page',extra=>{broken=true;void extra.close().catch(()=>{});});
    page.on('pageerror',()=>{broken=true;});
    page.on('dialog',dialog=>{broken=true;void dialog.dismiss().catch(()=>{});});
    page.on('download',download=>{broken=true;void download.cancel().catch(()=>{});});
    page.on('console',message=>{
      if(message.type()!=='error'||!message.text().includes('Content Security Policy'))return;
      run.blocked++;
      if(/(script-src|worker-src|connect-src|frame-src|form-action)/.test(message.text()))broken=true;
    });
    const url=site+'/'+plan.entry.split('/').map(encodeURIComponent).join('/');
    await page.goto(url,{waitUntil:'load',timeout:6500});
    if(new URL(page.url()).origin!==site)throw new Error();
    const before=await observe(page,plan.assertion);
    if(before!==undefined&&before.length<=browserLimits.observation&&!sensitive(before))run.before=before;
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
    }
    // Require a stable, visible observation. A missing or ambiguous locator
    // cannot provide evidence of a mismatch, even for a count assertion.
    fault='TARGET_UNAVAILABLE';
    const end=performance.now()+1800;
    let value:string|undefined,repeats=0;
    const matches=(v:string)=>plan.assertion.type==='includes'?v.includes(plan.assertion.expected):v===plan.assertion.expected;
    do {
      stop.throwIfAborted();
      const next=await observe(page,plan.assertion);
      repeats=next===value&&next!==undefined?repeats+1:0;
      value=next;
      if(value&&matches(value)&&repeats>=2)break;
      await delay(100,undefined,{signal:stop});
    }while(performance.now()<end);
    if(value===undefined)throw new Error();
    if(!value||value.length>browserLimits.observation||repeats<2) {fault='INVALID_OBSERVATION';throw new Error();}
    fault='SENSITIVE_OBSERVATION';
    if(sensitive(value)||sensitive(await page.locator('body').innerText()))throw new Error();
    run.observed=value;
    fault='SCREENSHOT_MISSING';
    const image=await page.screenshot({type:'png',animations:'disabled',timeout:3300,mask:[page.locator('input[type="password"]')]});
    if(!image.byteLength||image.byteLength>4*1024*1024)throw new Error();
    screenshot=image;run.screenshotHash=sourceHash(image);
    if(broken)reject('INCOMPLETE_PAGE');
    else if(await observe(page,plan.assertion)!==value)reject('INVALID_OBSERVATION');
    else {
      run.status=matches(value)?'pass':'fail';
      run.reason=run.status==='pass'?'MATCH':'MISMATCH';
    }
  } catch {
    reject(fault==='SENSITIVE_OBSERVATION'?fault:broken?'INCOMPLETE_PAGE':fault);
  } finally {
    stop.removeEventListener('abort',close);
    await browser?.close().catch(()=>{});
    if(stop.aborted)reject(signal.aborted?'CANCELLED':'TIMEOUT');
    run.elapsedMs=Math.round(performance.now()-started);
  }
  return {run,screenshot};
}
