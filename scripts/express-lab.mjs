// The parent starts this fixed launcher in a new, explicitly approved copy.
// Only generated test accounts and a relative, verified entry reach stdin.
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import express from 'express';
const input=createInterface({input:process.stdin});
let server,db;
const send=data=>process.stdout.write(JSON.stringify(data)+'\n');
const close=async()=>{
  if(server){
    const done=new Promise(resolve=>server.close(resolve));
    server.closeAllConnections();await done;
  }
  db?.close();
};
try{
  const [line]=await once(input,'line');
  const {entry,accounts}=JSON.parse(line);
  if(!/^(?:[a-zA-Z][\w-]*\/){1,6}[a-zA-Z][\w.-]*\.(?:ts|m?js)$/.test(entry)||entry.includes('..'))throw Error('Invalid entry');
  const code=await import(pathToFileURL(resolve('application',entry)).href);
  db=new DatabaseSync(join(process.cwd(),'data','test.sqlite3'),{allowExtension:false,enableDoubleQuotedStringLiterals:false});
  db.exec('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;');
  const app=express();
  app.disable('x-powered-by');app.disable('etag');
  app.use(express.json({limit:'16kb'}));
  await code.createTestApp({app,db,accounts});
  server=createServer(app);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  send({event:'ready',port:server.address().port});
  if(!input.closed)await once(input,'close');
  await close();send({event:'closed'});
}catch{
  try{await close();}catch{}
  process.exitCode=1;input.close();
}
