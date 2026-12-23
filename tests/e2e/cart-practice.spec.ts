import {test,expect} from '@playwright/test';
import {join,resolve,relative} from 'node:path';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
// @ts-ignore compiled workbench API
import {startWorkbench} from '../../apps/host/dist/api.js';

test('the offline first-run example needs consent, exposes a real discrepancy and keeps the same assertion on retest',async({page})=>{
  test.setTimeout(120000);
  const directory=join(process.cwd(),'output/ui-refresh/cart-trial',randomUUID());
  const host=await startWorkbench({directory,registryDirectory:join(directory,'registry'),port:0});
  const builtIn=join(process.cwd(),'samples/mini-store/jianshi-cart.html');
  const original=await readFile(builtIn,'utf8');
  const posts:string[]=[];
  page.on('request',r=>{if(r.method()==='POST') posts.push(new URL(r.url()).pathname);});
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  try{
    for(const [token,body,status] of [['',{},401],[host.token,{},400],[host.token,{confirmed:true,path:'ignored'},400]] as const){
      const r=await fetch(host.url+'/api/examples/cart',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
      expect(r.status).toBe(status);
    }
    await page.goto(host.url);
    await page.setViewportSize({width:1280,height:900});
    await expect(page.getByRole('button',{name:'创建购物车练习副本'})).toBeVisible();
    await page.screenshot({path:'output/ui-refresh/screenshots/first-start.png',fullPage:true});
    await click('创建购物车练习副本');
    await expect(page.getByRole('status').filter({hasText:'购物车副本已准备'})).toBeVisible();
    const folder=await page.getByRole('textbox',{name:'项目目录',exact:true}).inputValue();
    const file=resolve(folder,'jianshi-cart.html');
    expect(relative(resolve('practice-projects'),file)).toMatch(/^[0-9a-f-]{36}[\\/]购物车示例（练习副本）[\\/]jianshi-cart\.html$/);
    expect(await readFile(file,'utf8')).toBe(original);
    expect(posts).toEqual(['/api/examples/cart']);
    await click('导入源码');
    await click('检查页面交互');
    await click('载入购物车练习');
    await expect(page.getByRole('textbox',{name:'检查名称'})).toHaveValue('加入购物车后数量增加一件');
    await expect(page.getByRole('combobox',{name:'比较方式'})).toHaveValue('increase');
    await expect(page.getByRole('textbox',{name:'变化量'})).toHaveValue('1');
    await expect(page.getByRole('button',{name:'运行页面检查'})).toBeDisabled();
    const consent=page.getByRole('checkbox',{name:/我确认这些文件可信/});
    await consent.check();
    await click('运行页面检查');
    const report=page.locator('article[data-outcome]');
    await expect(report).toHaveAttribute('data-outcome','fail',{timeout:42000});
    await expect(report.locator('.difference-values dd')).toHaveText(['0','1','2']);
    await report.getByText('查看页面截图').click();
    await expect(report.getByRole('img')).toBeVisible();
    await page.evaluate(()=>scrollTo(0,0));
    await page.screenshot({path:'output/ui-refresh/screenshots/cart-failure.png',fullPage:true});
    await writeFile(file,original.replace('quantity += 2;','quantity += 1;'));
    await click('重新读取最新文件');
    await expect(consent).not.toBeChecked();
    await consent.check();
    await click('按原方案运行页面复测');
    await expect(report).toHaveAttribute('data-outcome','pass',{timeout:42000});
    await expect(report.locator('.difference-values dd')).toHaveText(['0','1','1']);
    await expect(report).toContainText('原差异在本次条件下未复现');
    await page.evaluate(()=>scrollTo(0,0));
    await page.screenshot({path:'output/ui-refresh/screenshots/cart-retest.png',fullPage:true});
    expect(await readFile(builtIn,'utf8')).toBe(original);
    expect(posts.filter(p=>/\/(discovery|check|prepare|run|load|publish|candidate)$/.test(p))).toEqual([]);
    expect(posts.filter(p=>p.endsWith('/browser-runs'))).toHaveLength(2);
  }finally{await host.close();}
});
