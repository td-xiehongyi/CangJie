import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
// @ts-ignore compiled API
import {startWorkbench} from '../../apps/host/dist/api.js';

test('a local HTML project needs no server recipe, preserves evidence and retests the frozen browser plan',async({page})=>{
  test.setTimeout(120000);
  const dir=join(process.cwd(),'output/ui-refresh/browser-e2e',randomUUID()),site=join(dir,'site');
  await mkdir(site,{recursive:true});
  const file=join(site,'index.html');
  const source=(value:string)=>'<!doctype html><html lang="zh"><meta charset="utf-8"><title>购物清单</title><h1>购物清单</h1><p id="total">0</p><button onclick="document.querySelector(\'#total\').textContent='+value+'">添加一项</button></html>';
  await writeFile(file,source('2'));
  const host=await startWorkbench({directory:join(dir,'workbench'),registryDirectory:join(dir,'registry'),port:0});
  const errors:string[]=[],posts:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname)});
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  const target=page.getByRole('region',{name:'浏览器业务验收'});
  const consent=page.getByRole('checkbox',{name:/我确认这些文件可信/});
  try {
    await page.goto(host.url);
    await page.getByRole('textbox',{name:'项目目录',exact:true}).fill(site);
    await button('导入源码').click();
    await button('检查页面交互').click();
    await expect(target).toBeVisible();
    await target.getByRole('textbox',{name:'检查名称'}).fill('购物清单增加一项');
    await button('添加操作').click();
    await target.getByRole('textbox',{name:'目标名称'}).first().fill('添加一项');
    await target.getByRole('textbox',{name:'目标名称'}).last().fill('total');
    await target.getByRole('textbox',{name:'预期结果'}).fill('1');
    await expect(button('运行页面检查')).toBeDisabled();
    await consent.check();
    await target.getByRole('textbox',{name:'检查名称'}).fill('新增商品后数量增加一项');
    await expect(consent).not.toBeChecked();
    await consent.check();
    await button('设置').click();
    await page.getByRole('button',{name:/^返回：/}).click();
    await expect(target.getByRole('textbox',{name:'检查名称'})).toHaveValue('新增商品后数量增加一项');
    await expect(target.getByRole('textbox',{name:'预期结果'})).toHaveValue('1');
    await expect(consent).not.toBeChecked();
    await consent.check();
    for(const width of [390,1280]){
      await page.setViewportSize({width,height:900});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
      await page.screenshot({path:'output/ui-refresh/screenshots/page-check-'+width+'.png',fullPage:true});
    }
    expect(posts.filter(s=>s.endsWith('/browser-runs'))).toEqual([]);
    await button('运行页面检查').click();
    await expect(target.getByRole('heading',{name:/发现差异/})).toBeVisible({timeout:42000});
    const originalUrl=page.url();
    await target.getByText('团队验收摘要',{exact:true}).click();
    const summary=target.getByLabel('团队验收摘要预览');
    await expect(summary).toContainText('本次结论 · 发现问题');
    await expect(summary).not.toContainText('新增商品后数量增加一项');
    await target.getByText('团队验收摘要',{exact:true}).click();
    await target.getByText('查看页面截图').click();
    await expect(target.getByRole('img')).toBeVisible();
    expect(await target.getByRole('img').evaluate((el:HTMLImageElement)=>el.naturalWidth)).toBe(1100);
    await target.getByText('预览页面修复材料').click();
    await expect(target.getByText(/实际 "2"/)).toBeVisible();
    await page.reload();
    await expect(target.getByRole('heading',{name:/发现差异/})).toBeVisible();
    await expect(consent).not.toBeChecked();
    await page.getByRole('button',{name:'设置',exact:true}).click();
    await page.getByRole('button',{name:/^返回：/}).click();
    await expect(page).toHaveURL(originalUrl);
    await expect(target.getByRole('heading',{name:/发现差异/})).toBeVisible();
    await writeFile(file,source('1'));
    await consent.check();
    await button('重新读取最新文件').click();
    await expect(consent).not.toBeChecked();
    await consent.check();
    await button('按原方案运行页面复测').click();
    await expect(target.getByText('原差异在本次条件下未复现。',{exact:true})).toBeVisible({timeout:42000});
    for(const width of [390,1280]){
      await page.setViewportSize({width,height:900});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
      await page.screenshot({path:'output/ui-refresh/screenshots/page-retest-'+width+'.png',fullPage:true});
    }
    await button('查看原页面检查').click();
    await expect(page).toHaveURL(originalUrl);
    await expect(target.getByRole('heading',{name:/发现差异/})).toBeVisible();
    await button('新建页面检查').click();
    await target.getByRole('combobox',{name:'复用历史检查方案'}).selectOption({index:1});
    await expect(target.getByRole('textbox',{name:'检查名称'})).toHaveValue('新增商品后数量增加一项');
    await expect(consent).not.toBeChecked();
    expect(posts.filter(s=>s.endsWith('/browser-runs'))).toHaveLength(2);
    expect(posts.filter(s=>/\/(prepare|run|discovery|candidate|load)$/.test(s))).toEqual([]);
    expect(errors).toEqual([]);
  } finally {await host.close();}
});
