import type {Locator,Page} from 'playwright-core';
import type {LabResource,LabValue,LanguagePlan} from '@website-verification/contracts/joint';
import type {Values} from '../sync.js';
import {requireEvidence} from '../driver.js';
import {formRoutes} from './catalog.js';

function formCheck(v:unknown):asserts v{requireEvidence(v,'JOINT_FORM');}
export async function unique(locator:Locator){
  formCheck(await locator.count()===1);
  return locator;
}
export async function checkbox(input:Locator,value:boolean){
  await unique(input);
  formCheck(await input.getAttribute('type')==='checkbox'&&await input.isEnabled());
  if(await input.isChecked()!==value){
    const label=input.locator('xpath=ancestor::label[1]');
    if(await label.count()===1&&await label.isVisible())await label.click();
    else await input.setChecked(value);
  }
  formCheck(await input.isChecked()===value);
}
export async function fill(form:Locator,data:Record<string,LabValue>){
  for(const [key,value] of Object.entries(data)){
    const input=await unique(form.locator('[name="'+key+'"]'));
    if(typeof value==='boolean'){await checkbox(input,value);continue;}
    formCheck(await input.isVisible()&&await input.isEditable());
    const kind=await input.evaluate(n=>n instanceof HTMLInputElement?n.type:n instanceof HTMLTextAreaElement?'textarea':'');
    formCheck(['url','text','search','textarea'].includes(kind));
    await input.fill(value);
  }
  for(const [key,value] of Object.entries(data)){
    const input=form.locator('[name="'+key+'"]');
    formCheck(typeof value==='boolean'?await input.isChecked()===value:await input.inputValue()===value);
  }
}
export function localReturn(url:URL,allowed:string[]){
  if(url.hash)return false;
  if(!url.search)return true;
  const parts=[...url.searchParams.entries()];
  if(parts.length!==1)return false;
  const [name,destination]=parts[0]!;
  return ['next','return','return_url','redirect_to'].includes(name)&&/^\/[a-zA-Z0-9_/-]+$/.test(destination)&&
    !destination.includes('//')&&allowed.includes(destination)&&new URL(destination,url).origin===url.origin;
}
export async function submit(p:Page,form:Locator,origin:string,scope:string,allowed:string[]=[]){
  await unique(form);
  const url=new URL(await form.getAttribute('action')||p.url(),p.url());
  formCheck(url.origin===origin&&!url.username&&!url.password&&localReturn(url,allowed)&&
    (scope==='settings'?/^\/settings\/(?:update|general|profile|preferences|save)\/?$/.test(url.pathname):url.pathname===scope));
  const submit=await unique(form.locator('input[type="submit"]:visible,button[type="submit"]:visible,button:not([type]):visible'));
  const waiting=p.waitForResponse(response=>response.url()===url.href&&response.request().method()==='POST');
  const [res]=await Promise.all([waiting,submit.click()]);
  return {path:url.pathname,status:res.status()};
}
export function rowProjection(keys:string[],row:Values):Values{
  return Object.fromEntries(['id',...keys].map(k=>[k,row[k]??null]));
}
export function viewLabel(resource:LabResource){
  return resource.name.replace(/([a-z0-9])([A-Z])/g,'$1-$2').toLowerCase();
}
export function singular(name:string){
  return name.endsWith('ies')?name.slice(0,-3)+'y':/(?:ses|xes|zes|ches|shes)$/.test(name)?name.slice(0,-2):name.replace(/(?<!s)s$/,'');
}
function rowNames(r:LabResource){
  const leaf=r.collection.split('/').filter(Boolean).at(-1)!.toLowerCase();
  return [...new Set([viewLabel(r),leaf,singular(leaf)])].filter(x=>/^[a-z][a-z0-9_-]*$/.test(x));
}
// A generic sharing request must match one private collaboration switch.
// Never select the first checkbox, nor a public or guest sharing control.
export function preferenceControl(p:Page,plan:LanguagePlan,label?:string){
  if(label)return p.getByLabel(label,{exact:true});
  const words=rowNames(plan.resource).map(x=>x.replace(/[-_]/g,' ')).filter(x=>!/\b(public|external|global|anonymous|all|guest|open)\b/i.test(x));
  const noun=words.length?'(?:(?:'+words.join('|')+') )?':'';
  const pattern=new RegExp('^(?:(?:enable|allow|turn on) '+noun+'sharing|(?:开启|启用)(?:共享|分享)(?:功能)?)$','i');
  return p.getByLabel(pattern);
}
export async function webRows(p:Page,plan:LanguagePlan,pages:readonly string[]=[]){
  // An unmarked table row can identify its record through a registered edit
  // link. The link is inspected only. Row position and expected values are
  // never used to choose a record or an identifier.
  const base=plan.actions.find(a=>a.kind==='create')?.view?.page;
  const routes=base?formRoutes(pages,base,false):[];
  const edit=routes.length===1?routes[0]!:null;
  const output=await p.evaluate(({entities,fields,edit})=>{
    const main=document.querySelectorAll('main,[role="main"]');
    if(main.length!==1)return;
    const container=main[0]!;
    const visible=(x:Element)=>x.getClientRects().length>0&&getComputedStyle(x).visibility!=='hidden'&&!x.closest('[hidden],[aria-hidden="true"]');
    if(!visible(container)||!container.querySelector('h1,[role="heading"]')||
      Array.from(container.querySelectorAll('[role="alert"],[aria-invalid="true"],.error,.is-error,.pagination [rel="next"],a[rel="next"]')).some(visible))return;
    // Some sites render a pager for a single page. Accept it only with one
    // explicit current-page link to this collection and no usable neighbours.
    // readList independently requires count === results.length and no cursors.
    const pagers=Array.from(container.querySelectorAll('.pagination'));
    const pointers=Array.from(container.querySelectorAll('[data-page],a[href*="page="]'));
    if(pagers.length||pointers.length){
      const pager=pagers[0];
      if(!pager||pagers.length!==1||!visible(pager)||pointers.some(n=>!pager.contains(n))||
         pager.querySelector('button,select,input,[role="button"]')||/…|\.{3}/.test(pager.textContent??''))return;
      const links=Array.from(pager.querySelectorAll<HTMLAnchorElement>('a'));
      const enabled=links.filter(a=>!a.closest('.disabled,[aria-disabled="true"]')||a.getAttribute('href')!=='#');
      const current=enabled[0];
      if(!current||enabled.length!==1||!current.hasAttribute('href')||!visible(current)||
         !pager.contains(current.closest('.active,[aria-current="page"]'))||current.innerText.trim()!=='1')return;
      let self:URL;
      try{self=new URL(current.href);}catch{return;}
      if(self.origin!==location.origin||self.username||self.password||self.pathname!==location.pathname||
        self.hash||self.searchParams.getAll('page').join(',')!=='1'||[...self.searchParams.keys()].some(k=>k!=='page'))return;
    }
    const identifiers=[...entities.map(entity=>'data-'+entity+'-id'),'data-id'];
    const anchors=identifiers.map(key=>({key,items:Array.from(container.querySelectorAll('['+key+']')).filter(visible)})).filter(m=>m.items.length);
    if(anchors.length>1)return;
    const tableRows=Array.from(container.querySelectorAll('table > tbody > tr')).filter(visible);
    if(!anchors.length&&tableRows.length&&edit){
      const table=tableRows[0]!.closest('table');
      if(!table||!table.tHead||table.tBodies.length!==1||table.tHead.rows.length!==1||
         tableRows.some(r=>r.parentElement!==table.tBodies[0]))return;
      anchors.push({key:'edit-link',items:tableRows});
    }
    if(!anchors.length){
      if(tableRows.length)return;
      const empty=Array.from(container.querySelectorAll('.empty,[data-empty="true"],.empty-state,[role="status"]')).filter(visible);
      if(empty.length!==1||container.querySelector('[aria-busy="true"]')||
        !/\b(no|nothing|empty|not found)\b|暂无|没有|无记录/i.test((empty[0] as HTMLElement).innerText)||
        /error|invalid|failed|错误/i.test((empty[0] as HTMLElement).innerText))return;
      return {rows:[],total:0,marker:'empty'};
    }
    const {key,items}=anchors[0]!;
    if(items.length>50)return;
    const group=items[0]!.parentElement;
    if(!group||items.some(item=>item.parentElement!==group))return;
    if(group.tagName==='TBODY'&&Array.from(group.children).filter(visible).length!==items.length)return;
    const attr=Array.from(group.attributes).filter(x=>/^data-(?:[a-z0-9-]+-)?total$/.test(x.name));
    if(attr.length>1||attr[0]&&!/^\d+$/.test(attr[0].value))return;
    const total=attr[0]?Number(attr[0].value):items.length;
    if(total!==items.length)return;
    const rows=[];
    for(const item of items){
      const links=Array.from(item.querySelectorAll<HTMLAnchorElement>('a[href]')).filter(visible);
      const linked:string[]=[];
      if(edit&&item instanceof HTMLTableRowElement){
        const [prefix,suffix]=edit.split('{id}') as [string,string];
        for(const link of links){
          let url:URL;
          try{url=new URL(link.href);}catch{continue;}
          if(!/^https?:$/.test(url.protocol)||url.origin!==location.origin||url.username||url.password||
             !url.pathname.startsWith(prefix)||!url.pathname.endsWith(suffix))continue;
          const id=url.pathname.slice(prefix.length,url.pathname.length-suffix.length);
          if(!/^[1-9]\d{0,13}$/.test(id)||url.search||url.hash)return;
          linked.push(id);
        }
      }
      const raw=key==='edit-link'?linked[0]:item.getAttribute(key);
      if(!raw||!/^[1-9]\d{0,13}$/.test(raw)||linked.length>1||linked.length===1&&linked[0]!==raw)return;
      const row:Record<string,string|number|null>={id:Number(raw)};
      const text=(x:Element)=>(x as HTMLElement).innerText.trim();
      for(const k of fields){
        const marked=Array.from(item.querySelectorAll('[data-field="'+k+'"],[itemprop="'+k+'"],.'+k)).filter(visible);
        if(marked.length>1)return;
        let node=marked[0];
        if(item instanceof HTMLTableRowElement){
          const head=item.closest('table')?.tHead;
          if(head&&head.rows.length!==1)return;
          const cells=Array.from(head?.rows[0]?.cells??[]);
          if(cells.some(c=>c.colSpan!==1||c.rowSpan!==1)||Array.from(item.cells).some(c=>c.colSpan!==1||c.rowSpan!==1))return;
          const columns=cells.filter(c=>visible(c)&&text(c).toLowerCase().replace(/[ -]+/g,'_')===k);
          if(columns.length>1)return;
          if(columns[0]){
            const cell=item.cells[columns[0].cellIndex];
            if(!cell||!visible(cell)||node&&!cell.contains(node))return;
            node??=cell;
          }
        }
        if(k==='url'||k==='link'||k==='website'){
          // A record may also link to history, authors or previews. Anchor the
          // destination to a unique semantic field, never to the expected URL.
          const explicit=links.filter(v=>node?.contains(v)||node===v);
          const primary=links.filter(v=>v.closest('[data-field="title"],[data-field="name"],[itemprop="name"],.title,.name,h2,h3,h4'));
          const group=explicit.length?explicit:primary.length?primary:links;
          const hrefs=[...new Set(group.map(v=>v.getAttribute('href')).filter(x=>x&&/^https?:\/\//.test(x)))];
          if(hrefs.length>1)return;
          row[k]=hrefs[0]??null;
        }else if(node){
          row[k]=text(node);
        }else if(['title','name','summary'].includes(k)){
          const candidates=links.filter(x=>/^https?:\/\//.test(x.getAttribute('href')??'')&&text(x)&&text(x)!==x.getAttribute('href'));
          if(candidates.length>1)return;
          row[k]=candidates[0]?text(candidates[0]):null;
        }else row[k]=null;
      }
      if(fields.some(k=>row[k]===null))return;
      rows.push(row);
    }
    return {rows,total,marker:key};
  },{entities:rowNames(plan.resource),fields:plan.display,edit});
  requireEvidence(output,'JOINT_FORM');
  requireEvidence(output.total===output.rows.length&&new Set(output.rows.map(row=>row.id)).size===output.total);
  return output;
}
