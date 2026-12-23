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

test('multiple page conditions share the same actions, revoke consent on edits and survive history reuse',async({page})=>{
  test.setTimeout(120000);
  const dir=join(process.cwd(),'output/ui-refresh/browser-e2e',randomUUID()),site=join(dir,'site');
  await mkdir(site,{recursive:true});
  await writeFile(join(site,'index.html'),`<meta charset="utf-8">
    <p id="stock">3.50</p><p id="stage">待确认</p><input id="owner" value="甲">
    <button onclick="document.getElementById('stock').textContent='3.25';document.getElementById('stage').textContent='已确认'">确认</button>`);
  const host=await startWorkbench({directory:join(dir,'workbench'),registryDirectory:join(dir,'registry'),port:0});
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  const view=page.getByRole('region',{name:'浏览器业务验收'});
  const condition=(n:number)=>view.getByRole('group',{name:'条件 '+n,exact:true});
  const consent=page.getByRole('checkbox',{name:/我确认这些文件可信/});
  try {
    await page.goto(host.url);
    await page.getByRole('textbox',{name:'项目目录',exact:true}).fill(site);
    await button('导入源码').click();
    await button('检查页面交互').click();
    await view.getByLabel('检查名称').fill('确认数量、状态与归属');
    await condition(1).getByLabel('目标名称').fill('stock');
    await condition(1).getByLabel('比较方式').selectOption('decrease');
    await condition(1).getByLabel('变化量').fill('0.25');
    await consent.check();
    await expect(button('运行页面检查')).toBeDisabled();
    await button('添加操作').click();
    await expect(consent).not.toBeChecked();
    await view.getByRole('group',{name:'第 1 步'}).getByLabel('目标名称').fill('确认');
    await consent.check();
    await button('添加条件').click();
    await expect(consent).not.toBeChecked();
    await condition(2).getByLabel('目标名称').fill('stage');
    await condition(2).getByLabel('比较方式').selectOption('transition');
    await condition(2).getByLabel('要求的操作前状态').fill('待确认');
    await condition(2).getByLabel('操作后状态').fill('已确认');
    await button('添加条件').click();
    await condition(3).getByLabel('目标名称').fill('owner');
    await condition(3).getByLabel('核对方式').selectOption('value');
    await condition(3).getByLabel('比较方式').selectOption('unchanged');
    await expect(condition(3).getByLabel('预期结果')).toHaveCount(0);
    await button('添加条件').click();
    await button('移除条件 4').click();
    for(const width of [390,1280]){
      await page.setViewportSize({width,height:900});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    }
    await consent.check();
    await button('运行页面检查').click();
    const report=view.locator('article[data-outcome]');
    await expect(report).toHaveAttribute('data-outcome','pass',{timeout:42000});
    await expect(report.locator('.difference-values dd')).toHaveText(['3.50','3.25','3.25','待确认','已确认','已确认','甲','甲','甲']);
    await page.reload();
    await expect(report.getByRole('heading',{name:/条件 [123] · 通过/})).toHaveCount(3);
    await report.getByText('预览页面修复材料').click();
    await expect(report.locator('details[open] pre')).toContainText('保持不变');
    await button('新建页面检查').click();
    await view.getByLabel('复用历史检查方案').selectOption({index:1});
    await expect(condition(3).getByLabel('比较方式')).toHaveValue('unchanged');
    await expect(condition(2).getByLabel('要求的操作前状态')).toHaveValue('待确认');
    await expect(condition(1).getByLabel('变化量')).toHaveValue('0.25');
    await expect(consent).not.toBeChecked();
  } finally {await host.close();}
});
