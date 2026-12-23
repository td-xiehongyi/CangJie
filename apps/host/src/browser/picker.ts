import type {Locator,Page} from 'playwright-core';
import {validBrowserTarget as validTarget,type BrowserPick,type BrowserTarget} from '@website-verification/contracts/browser';

export const viewport={width:1100,height:760};
type Candidate=Omit<BrowserPick,'target'>&{choices:BrowserTarget[]};

// Return bounded labels and locator suggestions, never form values. A page cannot supply code or new selector kinds.
async function candidates(page:Page):Promise<Candidate[]>{
  return page.evaluate(()=>{
    const out:Candidate[]=[];
    const tagPositions=new Map<string,number>();
    const nodes=document.querySelectorAll('body *');
    for(let i=0;i<nodes.length&&i<4000&&out.length<96;i++){
      const el=nodes[i];
      if(!(el instanceof HTMLElement))continue;
      const tag=el.tagName.toLowerCase();
      const position=(tagPositions.get(tag)??0)+1;
      tagPositions.set(tag,position);
      if(el.parentElement?.closest('button,a,[role=button]')&&!el.hasAttribute('data-testid')&&!el.id)continue;
      const control=el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement;
      const check=el instanceof HTMLInputElement&&['checkbox','radio'].includes(el.type);
      if(el instanceof HTMLInputElement&&!check&&!['text','search','number','email','tel','url'].includes(el.type))continue;
      if(el instanceof HTMLLabelElement&&(el.querySelector('input,textarea,select,button')||
        el.control instanceof HTMLInputElement&&['file','password','hidden'].includes(el.control.type)))continue;
      const button=tag==='button'||el.getAttribute('role')==='button';
      const content=control?'':el.innerText?.trim();
      if(!control&&!button&&(!content||content.length>300||el.childElementCount>0&&!['a','label','li','output'].includes(tag)))continue;
      if(el.closest('[inert],[hidden],[aria-hidden=true]')||el.matches(':disabled'))continue;
      const box=el.getBoundingClientRect();
      if(box.width<4||box.height<4||box.top<0||box.left<0||box.bottom>innerHeight||box.right>innerWidth)continue;
      const center=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
      if(!center||!el.contains(center))continue;
      const choices:BrowserTarget[]=[];
      const attr=el.getAttribute('data-testid');
      if(attr)choices.push({by:'testId',name:attr});
      if(el.id)choices.push({by:'id',name:el.id});
      const label=el.getAttribute('aria-label');
      if(button&&(label||content))choices.push({by:'button',name:(label||content)!});
      if(control){
        const caption=label||el.labels?.[0]?.innerText.trim();
        if(caption)choices.push({by:'label',name:caption});
      }
      if(el.classList.length===1)choices.push({by:'class',name:el.classList[0]!});
      if(position<=100)choices.push({by:'tag',name:tag,...(document.getElementsByTagName(tag).length>1?{position}:{})});
      const role=button||tag==='a'?'button':check?'toggle':control?'field':
        tag==='output'||el.getAttribute('role')==='status'?'output':'text';
      const labels:string[]=[];
      const hint=(s:string|null|undefined)=>{
        const name=s?.replace(/\s+/g,' ').trim().replace(/[：:]$/,'').trim();
        if(name&&name.length<=80&&!labels.includes(name)&&labels.length<6)labels.push(name);
      };
      hint(label);
      for(const ref of el.getAttribute('aria-labelledby')?.split(/\s+/).slice(0,3)??[]){
        const caption=document.getElementById(ref);
        if(caption?.getClientRects().length)hint(caption.innerText);
      }
      if(control){
        for(const caption of Array.from(el.labels??[]).slice(0,2))
          if(caption.getClientRects().length)hint(caption.innerText);
        hint(el.placeholder);
      }
      if(role==='button')hint(content);
      if(role==='output'||role==='text'){
        const prev=el.previousSibling;
        if(prev?.nodeType===Node.TEXT_NODE)hint(prev.textContent);
        const caption=el.previousElementSibling;
        if(caption instanceof HTMLElement&&caption.matches('label,dt,span,strong,b')&&
          caption.getClientRects().length&&!caption.childElementCount&&(prev===caption||!prev?.textContent?.trim()))hint(caption.innerText);
      }
      out.push({type:check?'checked':control?'value':'text',choices,role,hints:labels,
        x:Math.round(box.x),y:Math.round(box.y),width:Math.round(box.width),height:Math.round(box.height)});
    }
    return out;
  });
}

export async function previewPicks(page:Page,resolve:(t:BrowserTarget)=>Promise<Locator|undefined>,sensitive:(s:string)=>boolean){
  const raw=await candidates(page);
  if(!Array.isArray(raw)||raw.length>96)throw new Error('PREVIEW_UNAVAILABLE');
  const picks:BrowserPick[]=[];
  // Resolve with the exact same Playwright locator as the future check; ignore ambiguous matches.
  for(const {type,x,y,width,height,choices,role,hints} of raw){
    if(!['text','checked','value'].includes(type)||![x,y,width,height].every(Number.isSafeInteger)||
      x<0||y<0||width<1||height<1||x+width>viewport.width||y+height>viewport.height||!Array.isArray(choices))continue;
    for(const c of choices.slice(0,6)){
      const target:BrowserTarget={by:c.by,name:c.name,...(c.position!==undefined?{position:c.position}:{})};
      if(!validTarget(target)||sensitive(target.name)||target.position!==undefined&&
        (!Number.isSafeInteger(target.position)||target.position<1||target.position>100))continue;
      const el=await resolve(target);
      const box=await el?.boundingBox({timeout:500});
      if(!box||Math.abs(x-box.x)>1||Math.abs(y-box.y)>1||Math.abs(width-box.width)>1||Math.abs(height-box.height)>1)continue;
      const names=Array.isArray(hints)?hints.slice(0,6).filter(v=>typeof v==='string'&&v.length<=80&&
        !!v.trim()&&!/[\x00-\x1F\x7F]/.test(v)&&!sensitive(v)):[];
      picks.push({type,target,x,y,width,height,hints:names,
        role:role&&['button','toggle','field','output','text'].includes(role)?role:undefined});
      break;
    }
  }
  return picks;
}
