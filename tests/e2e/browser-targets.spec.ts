import {test,expect,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {listenLoopback} from '../../apps/host/dist/execution/ports.js';
import {build} from 'vite';
// @ts-ignore compiled API
import {startWorkbench} from '../../apps/host/dist/api.js';

async function fixture(page:Page,prepare:(path:string)=>Promise<void>){
 const dir=join(process.cwd(),'output/ui-refresh/target-e2e',randomUUID()),site=join(dir,'site');
 await mkdir(site,{recursive:true});
 await prepare(site);
 const host=await startWorkbench({directory:join(dir,'host'),registryDirectory:join(dir,'registry'),port:0});
 const errors:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));
 const button=(name:string)=>page.getByRole('button',{name,exact:true});
 const region=page.getByRole('region',{name:'浏览器业务验收'});
 const configure=async()=>{
   await region.getByLabel('检查名称').fill('增加库存');
   await button('添加操作').click();
   await region.getByLabel('目标名称').first().fill('入库');
   await region.getByLabel('目标名称').last().fill('total');
   await region.getByLabel('比较方式').selectOption('increase');
   await region.getByLabel('变化量').fill('1');
 };
 const open=async()=>{
   await page.goto(host.url);
   await page.getByRole('textbox',{name:'项目目录',exact:true}).fill(site);
   await button('导入源码').click();
   await expect(button('检查页面交互')).toBeVisible();
 };
 const close=async()=>{await host.close();expect(errors).toEqual([])};
 return {site,open,button,region,configure,close};
}

test('a Vite React entry requires a build and a rebuilt bundle replays the original business conditions',async({page})=>{
 test.setTimeout(120000);
 async function bundle(root:string,delta:number){
   await writeFile(join(root,'main.tsx'),'import React from "react";import {createRoot} from "react-dom/client";'+
     'function Stock(){const [count,set]=React.useState(2);return <><button onClick={()=>set(count+'+delta+')}>入库</button><output id="total">{count}</output></>}'+
     'createRoot(document.getElementById("root")).render(<Stock/>);');
   await build({root,configFile:false,logLevel:'error',build:{emptyOutDir:false}});
 }
 const {site,open,button,region,configure,close}=await fixture(page,async root=>{
   await writeFile(join(root,'index.html'),'<meta charset="utf-8"><div id="root"></div><script type=module src="/main.tsx"></script>');
   await bundle(root,0);
 });
 try{
   await open();
   await expect(page.getByText(/含需构建的入口或模块.*main\.tsx/)).toBeVisible();
   await button('检查页面交互').click();
   await expect(region.getByText(/含需构建的入口或模块.*main\.tsx/)).toBeVisible();
   await expect(button('运行页面检查')).toBeDisabled();
   await region.getByLabel('页面来源').selectOption('build');
   const consent=page.getByRole('checkbox',{name:/我确认这些文件可信/});
   await expect(consent).toBeDisabled();
   await button('读取并核对构建文件').click();
   await expect(region.getByText(/已读取 .*构建文件/)).toBeVisible();
   await configure();
   await consent.check();
   await button('运行页面检查').click();
   const failed=region.locator('article[data-outcome="fail"]');
   await expect(failed).toBeVisible({timeout:42000});
   await expect(failed.locator('dd')).toHaveText(['2','3','2']);
   await expect(button('按原方案运行页面复测')).toBeDisabled();
   await bundle(site,1);
   await button('读取并核对构建文件').click();
   await expect(region.getByText(/构建文件已更新/)).toBeVisible();
   await consent.check();
   await button('按原方案运行页面复测').click();
   await expect(region.locator('article[data-outcome="pass"]')).toBeVisible({timeout:42000});
   await expect(region.getByText(/同一检查方案.*所选文件已变化/)).toBeVisible();
   await expect(consent).toBeDisabled();
 }finally{await close()}
});

test('an already running HTTP site needs no source HTML, contacts nothing before authorization and reauthorizes replay at 390px',async({page})=>{
 test.setTimeout(100000);
 await page.setViewportSize({width:390,height:844});
 let count=0,amount=2;
 const svc=createServer((req,res)=>{
   count++;
   res.setHeader('content-type','text/html');
   res.end('<meta charset=utf-8><button onclick="document.querySelector(\'output\').textContent='+amount+'">入库</button><output id=total>2</output>');
 });
 await listenLoopback(svc);
 const url='http://127.0.0.1:'+(svc.address() as {port:number}).port+'/';
 const {open,button,region,configure,close}=await fixture(page,async root=>writeFile(join(root,'app.ts'),'export const name="stock";'));
 try{
   await open();await button('检查页面交互').click();
   await region.getByLabel('页面来源').selectOption('local');
   await region.getByLabel('本机网址').fill(url);
   await configure();
   const consent=page.getByRole('checkbox',{name:/我确认这是可信的测试网站/});
   await consent.check();
   await region.getByLabel('本机网址').fill(url+'another');
   await expect(consent).not.toBeChecked();
   await region.getByLabel('本机网址').fill(url);
   await expect(button('运行页面检查')).toBeDisabled();
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   expect(count).toBe(0);
   await consent.check();await button('运行页面检查').click();
   await expect(region.locator('article[data-outcome="fail"]')).toBeVisible({timeout:42000});
   await expect(consent).not.toBeChecked();
   expect(count).toBe(1);
   await expect(button('按原方案运行页面复测')).toBeDisabled();
   amount=3;
   await consent.check();await button('按原方案运行页面复测').click();
   await expect(region.locator('article[data-outcome="pass"]')).toBeVisible({timeout:42000});
   await expect(region.getByText(/同一检查方案.*读取的响应已变化/)).toBeVisible();
   expect(count).toBe(2);
   await button('新建页面检查').click();
   await region.getByLabel('复用历史检查方案').selectOption({index:1});
   await expect(region.getByLabel('本机网址')).toHaveValue(url);
   await expect(consent).not.toBeChecked();
   expect(count).toBe(2);
 }finally{svc.closeAllConnections();svc.close();await close()}
});

test('a static source plan suggests dependencies without silently authorizing files',async({page})=>{
 const {open,button,region,configure,close}=await fixture(page,async root=>{
   await writeFile(join(root,'index.html'),'<meta charset=utf-8><button>入库</button><output id=total>2</output><script src="./app.js"></script>');
   await writeFile(join(root,'app.js'),'document.querySelector("button").onclick=()=>document.getElementById("total").innerText="3";');
   await writeFile(join(root,'extra.js'),'throw new Error("unselected");');
 });
 try{
   await open();await button('检查页面交互').click();
   await expect(region.getByText(/尚未选择依赖.*app\.js/)).toBeVisible();
   await configure();
   const consent=page.getByRole('checkbox',{name:/我确认这些文件可信/});
   await expect(consent).toBeDisabled();
   await button('选中识别到的依赖').click();
   await expect(region.getByText(/已选 1 项/)).toBeVisible();
   await consent.check();await button('运行页面检查').click();
   await expect(region.locator('article[data-outcome="pass"]')).toBeVisible({timeout:42000});
   await expect(region.getByText('本次需授权 index.html、app.js')).toBeVisible();
 }finally{await close()}
});
