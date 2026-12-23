import {test,expect,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
// @ts-ignore compiled workbench host
import {startWorkbench} from '../../apps/host/dist/api.js';
// @ts-ignore local deterministic discovery fixture
import {setupDiscovery,action,read,overview} from '../support/discovery.mjs';

function controls(page:Page){
  const posts:string[]=[],errors:string[]=[];
  page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname)});
  page.on('pageerror',e=>errors.push(e.message));
  const region=page.getByRole('region',{name:'浏览器业务验收'});
  const panel=region.getByRole('region',{name:'业务预期转换'});
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  const consent=region.getByRole('checkbox',{name:/我确认这些文件可信/});
  const reviewed=panel.getByRole('checkbox',{name:/我已核对原文/});
  const input=panel.getByLabel('业务预期原文');
  const count=(name:string)=>posts.filter(p=>p.endsWith('/browser-'+name)).length;
  const generate=async(text:string)=>{
    await input.fill(text);await button('生成页面草稿').click();
  };
  const preview=async()=>{
    await button('打开页面录制').click();
    await region.getByRole('checkbox',{name:/我授权本次录制/}).check();
    await button('加载操作预览').click();
    await expect(region.getByRole('img',{name:'临时会话中的页面'})).toBeVisible({timeout:40000});
  };
  return {button,region,panel,consent,reviewed,generate,preview,count,posts,errors,input};
}
async function open(page:Page,content:string){
  const dir=join(process.cwd(),'output/ui-refresh/intent-e2e',randomUUID()),source=join(dir,'site');
  const file=join(source,'index.html');
  await mkdir(source,{recursive:true});await writeFile(file,content);
  const host=await startWorkbench({directory:join(dir,'history'),registryDirectory:join(dir,'registry'),port:0});
  const ui=controls(page);
  try{
    await page.goto(host.url);
    await page.getByRole('textbox',{name:'项目目录',exact:true}).fill(source);
    await ui.button('导入源码').click();
    await ui.button('检查页面交互').click();
    await expect(ui.button('从业务预期生成')).toBeVisible();
    return {...ui,file,host};
  }catch(e){await host.close();throw e}
}

test('draft from plain language, preview, consent, discrepancy, and exact same-plan retest',async({page})=>{
  test.setTimeout(150000);
  const original=await readFile('samples/mini-store/jianshi-cart.html','utf8');
  const {file,host,button,region,panel,generate,preview,consent,reviewed,count,errors,posts}=await open(page,original);
  const text='点击“加入购物车”后，购物车数量应增加 1 件。';
  try{
    await consent.check();
    await button('从业务预期生成').click();
    await expect(consent).not.toBeChecked();await expect(consent).toBeDisabled();
    await generate(text+'订单要写入数据库。');
    await expect(panel.getByRole('alert')).toContainText('订单要写入数据库');
    await expect(button('填入页面方案')).toHaveCount(0);
    await expect(region.getByLabel('检查名称')).toHaveValue('');
    await generate(text);
    await expect(panel.getByText('还有 1 个目标待指定。')).toBeVisible();
    await expect(button('填入页面方案')).toBeDisabled();
    expect(count('intent')).toBe(2);
    expect(count('preview')+count('runs')+count('plans')).toBe(0);
    await preview();
    await expect(panel.getByLabel('操作 1对应元素').locator('option:checked')).toContainText('add');
    await expect(panel.getByLabel('条件 1对应元素').locator('option:checked')).toContainText('cart-count');
    await expect(button('保存为本地方案')).toBeDisabled();
    await reviewed.check();await button('填入页面方案').click();
    await expect(region.getByText(/已关联预期 · 手动输入/)).toBeVisible();
    await expect(region.getByLabel('检查名称')).toHaveValue('点击“加入购物车” · 核对购物车数量');
    await expect(region.getByLabel('变化量')).toHaveValue('1');
    await expect(button('运行页面检查')).toBeDisabled();
    await expect(button('打开页面录制')).toBeVisible();
    await button('保存为本地方案').click();
    await expect(region.getByText(/本地已保存/)).toBeVisible();
    await page.reload();
    await region.getByLabel('载入本地方案').selectOption({index:1});
    await expect(region.getByText(/已关联预期 · 手动输入/)).toBeVisible();
    expect(count('runs')).toBe(0);
    await consent.check();await button('运行页面检查').click();
    const result=region.locator('article[data-outcome]');
    await expect(result).toHaveAttribute('data-outcome','fail',{timeout:42000});
    await expect(result.locator('.difference-values dd')).toHaveText(['0','1','2']);
    await result.getByText('查看原始业务预期').click();
    await expect(result.getByText(text,{exact:true})).toBeVisible();
    await writeFile(file,original.replace('quantity += 2;','quantity += 1;'));
    await button('重新读取最新文件').click();
    await expect(consent).not.toBeChecked();
    await consent.check();await button('按原方案运行页面复测').click();
    await expect(result).toHaveAttribute('data-outcome','pass',{timeout:42000});
    await expect(result).toContainText('原差异在本次条件下未复现');
    await expect(result.locator('.difference-values dd')).toHaveText(['0','1','1']);
    expect(count('runs')).toBe(2);expect(count('preview')).toBe(1);
    expect(posts.filter(p=>/\/(discovery|run|load|publish|candidate)$/.test(p))).toEqual([]);
    expect(errors).toEqual([]);
  }finally{await host.close()}
});

test('resolve ambiguous names explicitly, retain recorded actions and reset review when draft changes on mobile',async({page})=>{
  test.setTimeout(150000);
  const {host,button,region,panel,generate,preview,consent,reviewed,errors,count}=await open(page,
    '<meta charset=utf-8><style>body{font-size:22px}button,input{font:inherit;margin:12px}</style>'+
    '<label>经办人<input id="owner"></label><button id="a">入库</button>'+
    '<button id="b" onclick="if(document.getElementById(\'owner\').value===\'小林\')document.querySelector(\'output\').textContent=\'4\'">入库</button>'+
    '<output aria-label="库存" id="qty">3</output>');
  try{
    await page.setViewportSize({width:390,height:850});
    await preview();
    await region.getByRole('button',{name:/选取 .*owner/}).click();
    await region.getByLabel('要填写的合成数据').fill('小林');
    await button('执行并记录填写').click();
    await expect(region.getByText(/临时会话执行 1 步/)).toBeVisible({timeout:40000});
    await button('从业务预期生成').click();
    await generate('“经办人”输入值为“小林”');
    await expect(panel).toContainText('保留当前 1 步操作');
    await reviewed.check();await button('填入页面方案').click();
    await expect(region.getByLabel('填写的测试值')).toHaveValue('小林');
    await preview();
    await button('从业务预期生成').click();
    await generate('在“经办人”填写“小林”，点击“入库”，库存增加 1，#owner 输入值为“小林”');
    await expect(panel).toContainText('存在多个同名目标');
    await expect(reviewed).toBeDisabled();
    const choice=panel.getByLabel('操作 2对应元素');
    await choice.selectOption({label:'元素 ID “a” · 入库'});
    await reviewed.check();
    await choice.selectOption({label:'元素 ID “b” · 入库'});
    await expect(reviewed).not.toBeChecked();
    await expect(button('填入页面方案')).toBeDisabled();
    await reviewed.check();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
    await button('填入页面方案').click();
    await expect(region.getByText('共 2 步 · 2 项条件')).toBeVisible();
    await region.getByLabel('检查名称').fill('入库检查');
    await expect(button('解除预期关联')).toBeVisible();
    await button('保存为本地方案').click();await expect(region.getByText(/本地已保存/)).toBeVisible();
    await consent.check();
    await region.getByLabel('变化量').fill('5');
    await expect(button('解除预期关联')).toHaveCount(0);await expect(consent).not.toBeChecked();
    await region.getByLabel('载入本地方案').selectOption({index:1});
    await expect(region.getByLabel('变化量')).toHaveValue('1');
    await consent.check();await button('运行页面检查').click();
    await expect(region.locator('article[data-outcome="pass"]')).toBeVisible({timeout:42000});
    expect(count('runs')).toBe(1);expect(errors).toEqual([]);
  }finally{await host.close()}
});

test('project notes and confirmed current rules resolve by reference and cannot silently change on reload',async({page})=>{
  test.setTimeout(120000);
  const cleanup:Array<()=>unknown>=[];
  const x=await setupDiscovery({after:(fn:()=>unknown)=>cleanup.push(fn)},
    (p:any,n:number)=>n===1?action([read('src/orders.ts',1,9)]):overview(p.files));
  await writeFile(join(x.root,'index.html'),'<meta charset=utf-8><button id="save">保存</button><output id="status">已保存</output>');
  const host=await startWorkbench({directory:join(x.directory,'host'),registryDirectory:join(x.directory,'registry'),port:0});
  const call=async(path:string,body?:unknown)=>{
    const r=await fetch(host.url+'/api'+path,{headers:{authorization:'Bearer '+host.token,'content-type':'application/json'},
      ...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});
    const result=await r.json();expect(r.ok,JSON.stringify(result).slice(0,150)).toBe(true);return result;
  };
  const {button,panel,region,input,reviewed,errors,count}=controls(page);
  try{
    await call('/settings',{...x.config,key:'synthetic-qa-intent-key',remember:false});
    const p=await call('/source-projects',{directory:x.root,allowedPaths:['src','README.md','index.html']});
    const path='/projects/'+p.id;
    const initial=await call(path+'/discovery',{confirmed:true,scopeHash:p.scope.scopeHash,
      expectedRevision:p.revision,requestId:randomUUID()});
    let session;
    await expect.poll(async()=>{
      session=await call('/discovery/'+initial.id);return session.status;
    },{timeout:25000}).toBe('completed');
    const expectedBehavior=['点击 #save 后，#status 显示“已保存”','#save 显示“保存”'];
    const rule=await call(path+'/rules/confirm',{discoveryId:initial.id,suggestionId:session.result.suggestions[0].id,
      answers:{'请确认未付款订单可取消及库存恢复规则。':'权限单独检查'},expectedBehavior,expectedRevision:0,confirmed:true});
    const businessNotes='#status 显示“已保存”';
    await call(path+'/journey',{...await call(path+'/journey'),businessNotes});
    await page.goto(host.url+'/?page=verify&step=3&mode=browser&project='+p.id);
    await button('从业务预期生成').click();
    await expect(panel.getByLabel('预期来源')).toHaveValue('notes');
    await button('生成页面草稿').click();
    await reviewed.check();await button('填入页面方案').click();
    await expect(region.getByText(/已关联预期 · 已保存的业务说明/)).toBeVisible();
    await button('从业务预期生成').click();
    const choose=()=>panel.getByLabel('预期来源').selectOption(rule.contentHash);
    await choose();
    await button('复制到手动输入并改写').click();
    await expect(input).toHaveValue(expectedBehavior.join('\n'));
    await expect(panel.getByLabel('预期来源')).toHaveValue('manual');
    await choose();await button('生成页面草稿').click();
    await expect(panel).toContainText('以下 2 项条件');
    await reviewed.check();await button('填入页面方案').click();
    await expect(region.getByText(/已关联预期 · 已确认项目规则 · v1/)).toContainText(rule.contentHash);
    await button('保存为本地方案').click();
    await expect(region.getByText(/本地已保存/)).toBeVisible();
    await call(path+'/rules/'+rule.id+'/revise',{expectedRevision:1,expectedBehavior:[businessNotes],note:'需人工重新确认'});
    await button('保存为本地方案').click();
    await expect(region.getByRole('alert')).toContainText('关联来源已变化');
    await page.reload();await button('从业务预期生成').click();
    await expect(panel).toContainText('未确认或来源失效的规则不可用');
    await expect(panel.locator('option').filter({hasText:'已确认规则'})).toHaveCount(0);
    expect(x.requests.length).toBe(2);
    expect(count('runs')+count('preview')).toBe(0);expect(errors).toEqual([]);
  }finally{
    await host.close();
    for(const fn of cleanup.reverse())await fn();
  }
});

test('deadline in a mixed draft remains visible and cannot become a final-value plan',async({page})=>{
  const {host,button,panel,generate,region,count,errors}=await open(page,'<button>保存</button><output id="notice">已保存</output>');
  try{
    await region.getByLabel('检查名称').fill('保留现有名称');
    await button('从业务预期生成').click();
    await generate('点击“保存”后，#notice 应显示“已保存”，提示应在 3 秒内显示“已保存”。');
    const warning=panel.getByRole('alert');
    await expect(warning).toContainText('提示应在 3 秒内显示“已保存”');
    await expect(warning).toContainText('时限');
    await expect(button('填入页面方案')).toHaveCount(0);
    await expect(region.getByLabel('检查名称')).toHaveValue('保留现有名称');
    await generate('点击“保存”后，#notice 应显示“已保存”。');
    await expect(button('填入页面方案')).toBeDisabled();
    await expect(warning).toHaveCount(0);
    expect(count('preview')+count('runs')+count('plans')).toBe(0);
    expect(errors).toEqual([]);
  }finally{await host.close()}
});
