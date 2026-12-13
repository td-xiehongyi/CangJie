import {expect,type Page} from '@playwright/test';
/** User navigation only: never starts model or execution operations. */
export async function clickStep(page:Page,step:number){
 step=[6,7,8].includes(step)?5:step;
 const workspace=(n:number)=>n===1?'项目概览':n<=10?'业务检查':'结果与复测';
 const destination=page.getByRole('navigation',{name:'项目检查流程'}).getByRole('button',{name:workspace(step),exact:true});
 if(await destination.getAttribute('aria-current')!=='step')await destination.click();
 if([2,3,4,5,9,10].includes(step))await page.getByRole('navigation',{name:'当前阶段任务'}).locator(`button[data-step="${step}"]`).click();
}
export async function goStep(page:Page,step:number){
 step=[6,7,8].includes(step)?5:step;
 await clickStep(page,step);
 await expect.poll(()=>new URL(page.url()).searchParams.get('step')).toBe(String(step));
}
export const visibleLabel=(page:Page,name:string)=>page.getByLabel(name,{exact:true}).filter({visible:true});
