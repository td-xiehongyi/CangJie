import {createServer} from 'node:http';
import {once} from 'node:events';
import {short} from './language.mjs';

export const nowLocal=short.replace('经理在个人页不应看到该记录。',
  '由负责人把记录的名称换成「已核准」。经理打开个人页查找记录，结果应当看不见。');
// Keep exercising the unlocked model path after the shorter wording becomes local.
export const informal=nowLocal.replace('由负责人','请帮忙由负责人').replace('应当看不见','应当仍然看不见');
export function complete(clauses){
  return {version:1,steps:clauses.map(s=>s.locked??(s.line===4?
    {line:4,kind:'modify',actor:'负责人',record:'记录',via:'auto',fields:[{term:'名称',value:'已核准'}]}:
    {line:5,kind:'observe',actors:['经理'],views:['个人'],record:'记录',visible:false}))};
}

/** Deterministic HTTP transport fixture. It never loads real model settings. */
export async function loopbackPlanner(){
  const calls=[];
  let reply=complete;
  const server=createServer(async(req,res)=>{
    let data='';
    req.setEncoding('utf8');
    for await(const chunk of req)data+=chunk;
    const call={url:req.url,body:data,authenticated:req.headers.authorization==='Bearer fixture-credential-only'};
    calls.push(call);
    try{
      const input=JSON.parse(JSON.parse(data).messages[1].content).input;
      const output=await reply(input.clauses);
      res.writeHead(200,{'content-type':'application/json'});
      res.end(JSON.stringify({usage:{total_tokens:191},choices:[{finish_reason:'stop',message:{
        content:typeof output==='string'?output:JSON.stringify(output)}}]}));
    }catch{
      res.writeHead(400);res.end();
    }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const settings={serviceUrl:'http://127.0.0.1:'+server.address().port+'/v1',model:'fixture-v1',key:'fixture-credential-only',remember:false};
  return {settings,calls,answer:f=>{reply=f;},async close(){
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  }};
}
