import {test,expect} from '@playwright/test';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
// @ts-ignore built in the verification script
import {startWorkbench} from '../../apps/host/dist/api.js';

test('a draft survives reload and binds to the prepared project only after confirmation',async({page})=>{
  const directory=join(process.cwd(),'output/ui-refresh/workspaces',randomUUID());
  const host=await startWorkbench({directory,registryDirectory:join(directory,'registry'),port:0});
  const requests:string[]=[];
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{if(req.method()==='POST')requests.push(new URL(req.url()).pathname);});
  try {
    await page.goto(host.url);
    await page.getByRole('textbox',{name:'项目目录',exact:true}).fill(join(process.cwd(),'samples/ticket'));
    await page.getByRole('button',{name:'导入源码',exact:true}).click();
    await expect(page.getByRole('region',{name:'当前项目的静态支持情况'})).toContainText('符合当前静态支持条件');
    const project=new URL(page.url()).searchParams.get('project');
    const state=async()=>(await fetch(host.url+'/api/state',{headers:{authorization:'Bearer '+host.token}})).json();
    await page.screenshot({path:'output/ui-refresh/screenshots/overview.png',fullPage:true});
    await page.getByRole('button',{name:'手动选择检查'}).click();
    const choice=page.getByRole('checkbox',{name:'提交结果保存（草稿）'});
    await choice.check();
    await expect(page.getByText('已存为本地草稿',{exact:true})).toBeVisible();
    await page.reload();
    await expect(choice).toBeChecked();
    await expect(page.getByRole('button',{name:'保存并继续：运行检查',exact:true})).toBeDisabled();
    await expect(page.getByRole('complementary',{name:'本轮运行准备'})).toContainText('待准备');
    for(const width of [390,768,1280]){
      await page.setViewportSize({width,height:900});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
      await page.screenshot({path:'output/ui-refresh/screenshots/checks-'+width+'.png',fullPage:true});
    }
    expect(requests.some(path=>/\/(workflow|confirm|run|prepare|publish|candidate|discovery)$/.test(path))).toBe(false);
    await page.getByRole('button',{name:'核对并准备环境'}).click();
    await page.getByRole('button',{name:'检查并准备环境',exact:true}).click();
    await page.getByRole('checkbox',{name:'我同意在独立测试副本中创建用户并重置测试数据'}).check();
    await page.getByRole('button',{name:'执行环境检查',exact:true}).click();
    const approve=page.getByRole('button',{name:'确认预期并准备方案'});
    await expect(approve).toBeDisabled({timeout:30000});
    expect((await state()).projects.find((p:any)=>p.id===project).workflow.flows).toEqual({});
    await page.getByRole('checkbox',{name:'我已核对本轮预期与测试环境'}).check();
    await approve.click();
    await expect(page.locator('.step-heading h1')).toHaveText('检查方案');
    const snapshot=await state(),p=snapshot.projects.find((p:any)=>p.id===project);
    expect(p.workflow.flows.submit['save-rule']).toMatchObject({enabled:true,confirmed:true,environmentHash:p.environmentHash});
    expect(snapshot.runs).toEqual([]);
    expect(requests.some(path=>/\/(run|publish|candidate|discovery)$/.test(path))).toBe(false);
    expect(errors).toEqual([]);
  } finally {await host.close();}
});
