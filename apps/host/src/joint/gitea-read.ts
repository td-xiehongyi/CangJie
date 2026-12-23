import type {Page} from 'playwright-core';
import type {SQLInputValue} from 'node:sqlite';
import {giteaUsers} from './program.js';
import {integer,list,object,requireEvidence,string,tidy} from './driver.js';

export const web='/'+giteaUsers.owner+'/delivery',api='/api/v1/repos'+web;
// The Gitea footer renders per-request durations. Ignore only that line when
// it is inside the known footer, never timing-like text in the issue body.
export function denialText(full:string,footer:string){
  if(!footer||!full.endsWith(footer))return full;
  return full.slice(0,-footer.length)+footer.replace(/^Page: \d+(?:\.\d+)?ms Template: \d+(?:\.\d+)?ms$/m,'');
}
export async function denialPage(p:Page){
  const [full,footers]=await Promise.all([p.locator('body').innerText(),p.locator('footer').allInnerTexts()]);
  return footers.length===1?denialText(full,footers[0]!):full;
}
// Error pages can contain perfectly valid business titles such as "Not Found".
// Suppress a collision only on a byte-for-byte equivalent public denial message.
// A structured issue or the known private body is always evidence of exposure.
export function denialEvidence(title:string,body:string,reference:{status:number;text:string},
  target:{status:number;text:string;hasRecord:boolean}){
  const matchedTitle=target.text.includes(title);
  const sharedMessage=reference.status===404&&target.status===404&&target.text===reference.text;
  return {referenceStatus:reference.status,matchedTitle,sharedMessage,hasRecord:target.hasRecord,
    exposed:target.hasRecord||target.text.includes(body)||matchedTitle&&!sharedMessage};
}
export function hasIssueData(data:unknown):boolean{
  if(!data||typeof data!=='object')return false;
  return Object.entries(data).some(([k,v])=>['number','title','body','assignees','comments_url'].includes(k)||hasIssueData(v));
}
export const ascending=(a:{id:number},b:{id:number})=>a.id-b.id;
export function item(x:Record<string,unknown>){
  return {id:integer(x.number),title:string(x.title),
    assignees:list(x.assignees??[]).map(a=>string(a.login)).sort(),comments:integer(x.comments)};
}
export function basic(x:Record<string,unknown>){
  return {id:integer(x.number),title:string(x.title),state:string(x.state)};
}
export async function menu(p:Page){
  const names=await p.locator('.user-menu .header strong').allTextContents();
  requireEvidence(names.length===1,'JOINT_IDENTITY');return tidy(names[0]!);
}
export async function pageIssue(p:Page){
  const value=tidy(await p.locator('#issue-title-display h1:visible').innerText());
  const id=integer(Number(value.match(/#(\d+)$/)?.[1]));
  const state=tidy(await p.locator('.issue-state-label:visible').innerText()).toLowerCase();
  requireEvidence(state&&id>0);
  return {id,title:value.replace(/\s*#\d+$/,'').trim(),state};
}
export async function detailPage(p:Page){
  const summary=await pageIssue(p);
  const entries=await p.locator('.timeline-item.comment').evaluateAll(nodes=>nodes.flatMap(el=>{
    const content=el.querySelector<HTMLElement>('.comment-body');
    if(!content||!content.getClientRects().length)return [];
    return [{author:el.querySelector('a.timeline-avatar')?.getAttribute('href')?.replace(/^\//,''),body:content.innerText.trim()}];
  }));
  requireEvidence(entries.length>=1&&entries.length<=10);
  const assignees=(await p.locator('.ui.relaxed.list a[href*="assignee="]:visible').allInnerTexts()).map(tidy).sort();
  const control=p.locator('#status-button:visible');
  return {web:{...summary,body:string(entries[0]!.body),author:string(entries[0]!.author),assignees,
    comments:entries.slice(1).map(c=>[string(c.author),string(c.body)])},
    action:await control.count()?string(await control.getAttribute('value')):'',edit:await p.locator('#issue-title-edit-show').isVisible()};
}
export async function issueList(p:Page){
  const rows=await p.locator('#issue-list .flex-item:visible').evaluateAll(nodes=>nodes.map(el=>{
    const a=el.querySelector<HTMLAnchorElement>('a.issue-title');
    return {path:a?.getAttribute('href'),title:a?.innerText.trim(),comments:Number(el.querySelector<HTMLElement>('a.muted.flex-text-block')?.innerText.trim()||0),
      assignees:[...el.querySelectorAll('a.assignee')].map(link=>link.getAttribute('href')?.slice(1)).sort()};
  }));
  const body=tidy(await p.locator('body').innerText());
  const counts=body.match(/(\d+)\s+Open\s+(\d+)\s+Closed/i);
  requireEvidence(counts&&!await p.locator('a[rel="next"]:visible,.pagination .item.navigation.next:not(.disabled):visible').count());
  const items=rows.map(row=>{
    requireEvidence(row.path&&row.path.startsWith(web+'/issues/'));
    return {id:integer(Number(row.path.split('/').pop())),title:string(row.title),comments:integer(row.comments),assignees:row.assignees.map(string)};
  }).sort(ascending);
  const filter=await p.locator('a.active.item[href*="type="]').evaluateAll(nodes=>
    nodes.map(n=>new URL((n as HTMLAnchorElement).href).searchParams.get('type')).find(v=>v==='assigned'||v==='created_by'));
  return {items,counts:[Number(counts[1]),Number(counts[2])],filter:filter??'',ids:items.map(i=>i.id),titles:items.map(i=>i.title)};
}

type Rows=(table:string,sql:string,...args:SQLInputValue[])=>Record<string,unknown>[];
export class GiteaData{
  constructor(private readonly rows:Rows){}
  private one(table:string,sql:string,...params:SQLInputValue[]){
    const found=this.rows(table,sql,...params);requireEvidence(found.length===1);return found[0]!;
  }
  snapshot(){
    const repo=this.one('repository','SELECT id,num_issues,num_closed_issues FROM repository WHERE owner_name=? AND name=?',giteaUsers.owner,'delivery');
    const key=integer(repo.id);
    const members=this.rows('collaboration','SELECT u.name,c.mode FROM collaboration c JOIN user u ON c.user_id=u.id WHERE c.repo_id=? ORDER BY u.name',key)
      .map(m=>[string(m.name),integer(m.mode)]);
    const issues=this.rows('issue','SELECT i.id,i.[index] AS number,i.name,i.content,i.is_closed,i.num_comments,u.name AS author FROM issue i JOIN user u ON i.poster_id=u.id WHERE i.repo_id=? AND i.is_pull=0 ORDER BY i.[index]',key);
    const all=issues.map(i=>{
      const dbKey=integer(i.id);
      const assignees=this.rows('issue_assignees','SELECT u.name FROM issue_assignees a JOIN user u ON u.id=a.assignee_id WHERE a.issue_id=? ORDER BY u.name',dbKey).map(u=>string(u.name));
      const history=this.rows('comment','SELECT c.id,c.type,c.content,c.old_title,c.new_title,u.name AS author,a.name AS assigned FROM comment c JOIN user u ON u.id=c.poster_id LEFT JOIN user a ON a.id=c.assignee_id WHERE c.issue_id=? ORDER BY c.id',dbKey);
      const notes=history.filter(v=>v.type===0);
      requireEvidence(i.is_closed===0||i.is_closed===1);
      const db={id:integer(i.number),title:string(i.name),body:string(i.content),author:string(i.author),state:i.is_closed?'closed':'open',
        assignees,comments:notes.map(x=>[string(x.author),string(x.content)])};
      return {db,dbKey,dbComments:notes.map(n=>integer(n.id)),storedCount:integer(i.num_comments),
        events:history.map(x=>[integer(x.type),string(x.author)]),assignedTo:history.filter(v=>v.type===9).map(v=>string(v.assigned)),
        renames:history.filter(v=>v.type===10).map(v=>[string(v.old_title),string(v.new_title)])};
    });
    const open=all.filter(i=>i.db.state==='open'),closed=all.filter(i=>i.db.state==='closed');
    const row=(i:typeof all[number])=>({id:i.db.id,title:i.db.title,comments:i.storedCount,assignees:i.db.assignees});
    const count=integer(repo.num_issues),archive=integer(repo.num_closed_issues);
    return {all,members,items:all.map(row),byState:[open.map(row),closed.map(row)],
      distinct:new Set(all.map(v=>v.db.id)).size,counts:[open.length,closed.length],stored:[count-archive,archive],
      dbOpen:open.map(i=>i.db.id),dbClosed:closed.map(i=>i.db.id)};
  }
  at(id:number,snapshot=this.snapshot()){
    const {all,members,distinct,counts,stored,dbClosed,dbOpen}=snapshot;
    const found=all.filter(x=>x.db.id===id);requireEvidence(found.length===1);
    return {...found[0]!,members,distinct,counts,stored,dbClosed,dbOpen};
  }
}
export function issueData(x:Record<string,unknown>,comments:Record<string,unknown>[]){
  const api={...basic(x),author:string(object(x.user).login),body:string(x.body),assignees:item(x).assignees,
    comments:comments.map(n=>[string(object(n.user).login),string(n.body)])};
  return {api,apiKey:integer(x.id),apiComments:comments.map(c=>integer(c.id)),apiCount:integer(x.comments)};
}
