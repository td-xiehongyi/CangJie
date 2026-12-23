import {createHash,randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const stub='# Preview-only catalog. No application runs in this fixture.\n';
export function resource(name='Article',slug='articles'){
  const root='/v1/'+slug+'/',one=root+'{id}/';
  return {name,table:'library_'+slug,pk:'id',owner:'writer_id',collection:root,
    fields:Object.fromEntries(['title','body','name','url','is_shared','is_archived'].map(key=>
      [key,{column:'entry_'+key,kind:key==='url'?'url':key.startsWith('is_')?'flag':'text',writable:true}])),
    endpoints:[
      ['GET',root,'list'],['GET',one,'retrieve'],['GET',root+'shared/','shared'],['GET',root+'archived/','archived'],
      ['POST',root,'create'],['PATCH',one,'partial_update'],['POST',one+'archive/','archive'],['POST',one+'unarchive/','unarchive']
    ].map(([method,path,operation])=>({method,path,operation}))};
}
export const makeCatalog=(target=resource())=>{
  const base='/library/'+target.collection.split('/').filter(Boolean).at(-1);
  return {protocol:1,framework:'django-rest-sqlite',versions:['5.2.0','3.16.0'],fileCount:1,
    payloadHash:sha(JSON.stringify({'manage.py':sha(stub)})),settings:'library.settings',
    login:'/accounts/login/',userTable:'custom_accounts',csrf:'csrftoken',
    pages:[base,base+'/add',base+'/update/{id}',base+'/shared',base+'/archived','/settings/preferences/'],resources:[target]};
};
export const prose=[
  '投稿人和校对员各自登录。',
  '两人都在个人设置里开启共享功能。',
  '投稿人在新增页面添加一篇稿件，标题是“初稿”，内容为“首行，保留  空格。第二句”，不共享。',
  '投稿人在列表页能找到这篇稿件，一共 1 条。',
  '校对员在共享页看不到该稿件，共0条。',
  '投稿人在编辑页把标题改为“送审稿”，并开启共享。',
  '校对员能在共享页看到这篇稿件，共有 1 条。',
  '校对员的个人页仍不应看到这篇稿件。',
  '校对员不能通过详情接口读取这篇稿件。',
  '投稿人用接口将标题改成“校样”。',
  '校对员已经打开的共享页要在 2 秒内自动显示新标题。',
  '服务重启后，所有人重新登录。',
  '投稿人在个人页能看到这篇稿件。',
  '页面、接口和数据库中的编号、标题和内容要保持一致。'
].join('\n');
export const short=[
  '负责人和经理分别登录。',
  '负责人在新增页创建一条记录，名称为“审批中”。',
  '负责人在个人页应看到该记录，共1条。',
  '经理在个人页不应看到该记录。',
  '页面、接口和数据库的编号和名称应一致。'
].join('');
export const isolation=[
  '提交人、审核员和旁观者分别登录。',
  '提交人创建一条申请，名称为“同名”。',
  '审核员在新增页创建一条复核单，名称为“同名”。',
  '每个人的个人列表里应有且仅有自己创建的全部记录。',
  '审核员通过详情接口查看提交人创建的申请时，应返回404。',
  '提交人把申请的名称换成“已核准”。',
  '服务重启后，所有人重新登录。',
  '每个人的个人列表里应有且仅有自己创建的全部记录。',
  '数据库共两条，提交人和审核员各有一条，旁观者名下为空。',
  '页面、接口和数据库的编号和名称应一致。'
].join('\n');
export async function previewLab(){
  const root=resolve('output/ui-refresh/language-fixtures',randomUUID());
  const project=join(root,'preview'),file=join(project,'application','manage.py');
  await mkdir(join(project,'application'),{recursive:true});
  await writeFile(file,stub,{flag:'wx'});
  const raw=JSON.stringify(makeCatalog());
  await writeFile(join(project,'jianshi-lab.json'),raw,{flag:'wx'});
  const python=join(root,'python');
  await writeFile(python,'preview-only, non-executable',{flag:'wx'});
  const keys={JIANSHI_LAB_PYTHON:python,JIANSHI_LAB_SHA256:sha(raw)};
  const old=Object.fromEntries(Object.keys(keys).map(k=>[k,process.env[k]]));
  Object.assign(process.env,keys);
  const restore=()=>{for(const [k,v] of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;};
  return {root,project,file,keys,restore};
}
