import {test,expect} from '@playwright/test';
import {join} from 'node:path';
import {startWorkbench} from '../../apps/host/dist/api.js';
import {previewLab,prose,makeCatalog,isolation} from '../helpers/language.mjs';
import {understand} from '../../apps/host/dist/joint/language/parse.js';
import {webRows,preferenceControl,unique} from '../../apps/host/dist/joint/language/forms.js';

test('local creator isolation shows the expansion and stays read-only on a narrow screen',async({page})=>{
  const f=await previewLab();
  const host=await startWorkbench({directory:join(f.root,'workbench'),registryDirectory:join(f.root,'registry'),port:0});
  const posts:string[]=[];
  page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname);});
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  try{
    await page.goto(host.url);
    await page.getByRole('textbox',{name:'项目目录',exact:true}).fill(f.project);
    await button('导入源码').click();
    await button('多角色联合验收').click();
    const input=page.getByRole('textbox',{name:'中文业务预期',exact:true});
    await input.fill(isolation);
    await button('从原文生成联合方案').click();
    const review=page.getByRole('region',{name:'核对联合方案'});
    await expect(review).toContainText('第 4 句 · 个人列表隔离');
    await expect(review).toContainText('旁观者 · 共 0 条');
    await expect(review).toContainText('看不到　申请、复核单');
    await expect(review).toContainText('应看到　申请');
    await review.getByText('原文逐句对照',{exact:true}).click();
    await expect(review.locator('ol li').nth(5)).toContainText('已核准');
    await page.setViewportSize({width:390,height:844});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth)).toBeLessThanOrEqual(1);
    await expect(button('运行联合验收')).toBeDisabled();
    await input.fill(isolation.replace('提交人把申请','审核员把申请'));
    await button('从原文生成联合方案').click();
    await expect(page.getByRole('alert').filter({hasText:'第 6 句未转换'})).toBeVisible();
    await expect(review).toHaveCount(0);
    expect(posts.filter(x=>x.includes('/joint-model/')||x.endsWith('/joint-runs'))).toHaveLength(0);
  }finally{await host.close();f.restore();}
});

test('Chinese prose is the only business input, failed clauses do not launch, and edits invalidate consent',async({page})=>{
  const f=await previewLab();
  const host=await startWorkbench({directory:join(f.root,'workbench'),registryDirectory:join(f.root,'registry'),port:0});
  const errors:string[]=[],posts:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname);});
  try{
    const button=(name:string)=>page.getByRole('button',{name,exact:true});
    await page.goto(host.url);
    await page.getByRole('textbox',{name:'项目目录',exact:true}).fill(f.project);
    await button('导入源码').click();
    await button('多角色联合验收').click();
    const input=page.getByRole('textbox',{name:'中文业务预期',exact:true});
    const preview=button('从原文生成联合方案'),review=page.getByRole('region',{name:'核对联合方案'});
    await expect(input).toBeVisible();
    await expect(preview).toBeDisabled();
    await input.fill(prose.replace('将标题','除非退回，否则将标题'));
    await preview.click();
    await expect(page.getByRole('alert').filter({hasText:'第 10 句未转换'})).toBeVisible();
    await expect(review).toHaveCount(0);
    await input.fill(prose);
    const [res]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/joint-preview')),preview.click()]);
    expect(res.ok()).toBeTruthy();
    const body=res.request().postDataJSON();
    expect(Object.keys(body).sort()).toEqual(['expectation','expectedRevision','scopeHash','snapshotId']);
    expect(body.expectation).toBe(prose);
    await expect(review).toContainText('14 句已映射');
    const [file]=await Promise.all([page.waitForEvent('download'),button('保存验收方案').click()]);
    const plan=(await import('node:fs/promises')).readFile(await file.path(),'utf8');
    expect(await plan).toContain(prose);
    expect(await plan).toContain('PATCH /v1/articles/{id}/');
    expect(await plan).not.toContain((await res.json()).approval);
    await expect(review.getByRole('checkbox')).not.toBeChecked();
    await expect(review).toContainText('2 秒内自动同步');
    await review.getByText('原文逐句对照',{exact:true}).click();
    await expect(review.locator('ol li')).toHaveCount(14);
    await expect(review.locator('ol li').nth(10)).toContainText('原标签页');
    await expect(review.locator('ol li').nth(10)).toContainText('/v1/articles/shared/');
    await review.getByText('核对中文字段与实际列名',{exact:true}).click();
    await expect(review).toContainText('entry_body');
    for(const width of [1280,768,390]){
      await page.setViewportSize({width,height:900});
      await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth)).toBeLessThanOrEqual(1);
    }
    await expect(button('运行联合验收')).toBeDisabled();
    await review.getByRole('checkbox').check();
    await expect(button('运行联合验收')).toBeEnabled();
    await input.fill(prose.replace('2 秒内自动','刷新后'));
    await expect(review).toHaveCount(0);
    await preview.click();
    await expect(review).toContainText('刷新');
    await expect(review.getByRole('checkbox')).not.toBeChecked();
    expect(posts.filter(p=>p.endsWith('/joint-runs'))).toHaveLength(0);
    expect(posts.filter(p=>p.endsWith('/joint-preview'))).toHaveLength(3);
    expect(errors).toEqual([]);
  }finally{await host.close();f.restore();}
});

test('visible record evidence uses unique semantic fields and table headers, not matching strings, positions or unrelated links',async({page})=>{
  const plan={...understand(prose,makeCatalog()),display:['title','url']};
  async function present(s:string){await page.setContent('<main><h1>Review</h1>'+s+'</main>');}
  const row='<article data-article-id="83"><a href="https://old.invalid/old">Other</a><h2 class="title"><a href="https://data.invalid/83">Actual</a></h2></article>';
  await present(row);
  expect((await webRows(page,plan)).rows).toEqual([{id:83,title:'Actual',url:'https://data.invalid/83'}]);
  const table='<table><thead><tr><th>Order</th><th>Name</th></tr></thead><tbody><tr data-article-id="12"><td>Never</td><td>Observed</td></tr></tbody></table>';
  await present(table);
  expect((await webRows(page,{...plan,display:['name']})).rows).toEqual([{id:12,name:'Observed'}]);
  await present('<p class="empty">No results</p>');
  expect(await webRows(page,plan)).toEqual({rows:[],total:0,marker:'empty'});
  for(const invalid of [row+row,'<div></div>',row+'<a rel="next">More</a>',row.replace('article data','article data-id="83" data'),
    '<div data-total="2">'+row+'</div>','<p class="empty">No results, error loading</p>',
    row+'<div role="alert">Unavailable</div>',
    '<article data-article-id="83"><span>Actual</span></article>',table.replace('Order','Name')]){
    await present(invalid);
    await expect(webRows(page,invalid.startsWith('<table')?{...plan,display:['name']}:plan)).rejects.toThrow(/JOINT_FORM|JOINT_INCOMPLETE/);
  }
  const collaboration='<label><input type="checkbox" name="share">Enable article sharing</label>';
  const extra='<label><input type="checkbox" name="publish">Enable public article sharing</label>';
  await present(extra);
  await expect(unique(preferenceControl(page,plan))).rejects.toThrow(/JOINT_FORM/);
  await present(extra+collaboration);
  await expect(preferenceControl(page,plan)).toHaveAttribute('name','share');
  await present(collaboration+collaboration);
  await expect(unique(preferenceControl(page,plan))).rejects.toThrow(/JOINT_FORM/);
});

test('an unmarked table needs one registered same-origin edit link per visible row and a semantic header',async({page})=>{
  const cat=makeCatalog(),plan={...understand(prose,cat),display:['name']};
  const requests:string[]=[];
  await page.route('https://ui.example.invalid/**',async route=>{
    requests.push(route.request().url());
    await route.fulfill({status:200,contentType:'text/html',body:'<html><body></body></html>'});
  });
  await page.goto('https://ui.example.invalid/library/articles');
  const prefix='/library/articles',update=prefix+'/update/';
  const row=(link:string,attr='')=>'<tr '+attr+'><td><a href="/unrelated/55">Info</a></td><td>Repeated</td><td>'+link+'</td></tr>';
  const anchor=(uri:string)=>'<a href="'+uri+'">Change</a>';
  const present=async(body:string)=>{
    await page.setContent('<main><h1>Library</h1><table><thead><tr><th>Info</th><th>Name</th><th>Tools</th></tr></thead><tbody>'+body+'</tbody></table></main>');
  };
  const first=row(anchor(update+'83')),second=row(anchor(update+'61?'));
  await present(first+second);
  expect(await webRows(page,plan,cat.pages)).toEqual({rows:[{id:83,name:'Repeated'},{id:61,name:'Repeated'}],total:2,marker:'edit-link'});
  await expect(webRows(page,plan,[])).rejects.toThrow(/JOINT_FORM/);
  await expect(webRows(page,plan,[...cat.pages,prefix+'/{id}/edit'])).rejects.toThrow(/JOINT_FORM/);
  await present(row(anchor(prefix+'/97/edit/')));
  expect((await webRows(page,plan,[prefix+'/{id}/edit/'])).rows).toEqual([{id:97,name:'Repeated'}]);
  for(const body of [
    first+first,first+row(''),row(anchor(update+'55')+anchor(update+'43')),
    row(anchor('https://outside.invalid'+update+'22')),row(anchor('/v1/articles/update/5')),
    row(anchor(update+'bad')),row(anchor(update+'012')),row(anchor(update+'03?next=xyz')),
    row(anchor(update+'55?next=xyz')),row(anchor(update+'55#fragment')),
    row(anchor(update+'55'),'data-id="54"'),row(anchor(update+'55'),'data-id="55"')+second,
    row('<a hidden href="'+update+'55">Invisible</a>')]){
    await present(body);
    await expect(webRows(page,plan,cat.pages)).rejects.toThrow(/JOINT_FORM|JOINT_INCOMPLETE/);
  }
  expect(requests).toEqual(['https://ui.example.invalid/library/articles']);
});

test('a single-page navigator cannot mask additional or indeterminate pages',async({page})=>{
  const plan=understand(prose,makeCatalog());
  await page.route('https://ui.example.invalid/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<html><body></body></html>'}));
  await page.goto('https://ui.example.invalid/library/articles');
  const cells='<article data-id="27"><h2 class="title">Subject</h2><span class="body">Text</span></article>';
  const pager='<nav class="pagination"><span aria-disabled="true"><a href="#">Back</a></span>'+
    '<a aria-current="page" href="?page=1">1</a><span class="disabled"><a href="#">Forward</a></span></nav>';
  async function show(links:string){await page.setContent('<main><h1>Review</h1>'+cells+links+'</main>');}
  await show(pager);
  expect((await webRows(page,plan)).rows).toEqual([{id:27,title:'Subject',body:'Text'}]);
  for(const invalid of [pager+pager,pager.replace('page=1','page=2'),pager.replace('page=1','page=1&page=2'),
    pager.replace('?page=1','/other?page=1'),pager.replace('?page=1','https://outside.invalid/library/articles?page=1'),
    pager.replace('aria-current="page"',''),pager.replace('#">Forward','?page=2">Forward'),
    pager.replace('</nav>','<a href="?page=2">2</a></nav>'),pager.replace('</nav>','<button>Next</button></nav>'),
    pager.replace('</nav>','<span>…</span></nav>'),pager+'<a href="?page=3">3</a>','<span data-page="3">more</span>']){
    await show(invalid);
    await expect(webRows(page,plan)).rejects.toThrow(/JOINT_FORM/);
  }
});
