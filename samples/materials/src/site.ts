import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import type {Express,Request} from 'express';
import type {DatabaseSync} from 'node:sqlite';

type Member={username:string;role:string;password:string};
type Session=Pick<Member,'username'|'role'>&{id:string};
type Input={app:Express;db:DatabaseSync;accounts:Member[]};

// Isolated, single-item store. All account data and database handles are
// provided for the lifetime of one test instance. No production endpoints.
export function createTestApp({app,db,accounts}:Input){
  const dir=fileURLToPath(new URL('../public/',import.meta.url));
  db.exec(`
    CREATE TABLE members (uid TEXT PRIMARY KEY, login TEXT UNIQUE, duty TEXT NOT NULL);
    CREATE TABLE requisitions (
      no INTEGER PRIMARY KEY, requester TEXT NOT NULL REFERENCES members(uid),
      units INTEGER NOT NULL CHECK (units>0), decision TEXT NOT NULL, submission TEXT NOT NULL UNIQUE
    );
    CREATE TABLE warehouse (remaining INTEGER NOT NULL CHECK (remaining>=0));
    INSERT INTO warehouse VALUES (10);
  `);
  const sessions=new Map<string,Session>();
  for(const a of accounts)db.prepare('INSERT INTO members VALUES(?,?,?)').run(a.username,a.username,a.role);
  function member(req:Request){
    const auth=req.headers.authorization??'';
    return auth.startsWith('Bearer ')?sessions.get(auth.slice(7)):undefined;
  }
  for(const [path,file] of [['/','index.html'],['/app.js','app.js'],['/site.css','site.css']] as const)
    app.get(path,(_req,res)=>res.sendFile(file,{root:dir,lastModified:false}));
  app.post('/api/login',(req,res)=>{
    const user=accounts.find(a=>a.username===req.body.username&&a.password===req.body.password);
    if(!user){res.status(401).json({error:'invalid'});return;}
    const access=randomBytes(24).toString('hex');
    sessions.set(access,{id:user.username,username:user.username,role:user.role});
    res.json({access});
  });
  app.use('/api',(req,res,next)=>{
    if(!member(req)){res.status(401).json({error:'login_required'});return;}
    next();
  });
  app.get('/api/me',(req,res)=>res.json(member(req)));
  app.get('/api/requests',(req,res)=>{
    const who=member(req)!;
    const records=db.prepare('SELECT no AS id, requester AS owner, units AS quantity, decision AS state FROM requisitions WHERE requester=? OR ? ORDER BY no')
      .all(who.id,Number(who.role==='reviewer'));
    res.json({records,stock:db.prepare('SELECT remaining FROM warehouse').get()!.remaining});
  });
  app.post('/api/requests',(req,res)=>{
    const who=member(req)!;
    if(who.role!=='applicant'){res.status(403).json({error:'permission'});return;}
    const {key,quantity}=req.body;
    if(!Number.isSafeInteger(quantity)||quantity<=0||typeof key!=='string'||!/^[0-9a-f-]{36}$/.test(key)){
      res.status(400).json({error:'invalid'});return;
    }
    const prior=db.prepare('SELECT no,requester,units FROM requisitions WHERE submission=?').get(key);
    if(prior){
      if(prior.requester!==who.id||prior.units!==quantity){res.status(409).json({error:'inconsistent'});return;}
      res.json({id:prior.no});return;
    }
    const row=db.prepare("INSERT INTO requisitions (requester,units,submission,decision) VALUES (?,?,?,'待审核')").run(who.id,quantity,key);
    res.status(201).json({id:row.lastInsertRowid});
  });
  app.post('/api/requests/:id/:decision',(req,res)=>{
    const who=member(req)!;
    if(who.role!=='reviewer'){res.status(403).json({error:'permission'});return;}
    const {id,decision}=req.params;
    const item=db.prepare('SELECT no,units,decision FROM requisitions WHERE no=?').get(id);
    if(!item||!['approve','reject'].includes(decision!)){res.status(404).json({error:'missing'});return;}
    if(typeof item.no!=='number'||typeof item.units!=='number'){res.status(500).json({error:'invalid_row'});return;}
    if(item.decision!=='待审核'){res.status(409).json({error:'settled'});return;}
    const approved=decision==='approve';
    db.exec('BEGIN IMMEDIATE');
    try{
      if(approved){
        const updated=db.prepare('UPDATE warehouse SET remaining=remaining-? WHERE remaining>=?').run(item.units,item.units);
        if(!updated.changes){db.exec('ROLLBACK');res.status(409).json({error:'stock'});return;}
      }
      db.prepare('UPDATE requisitions SET decision=? WHERE no=?').run(approved?'已批准':'已驳回',item.no);
      db.exec('COMMIT');
      res.json({id:item.no});
    }catch{
      db.exec('ROLLBACK');res.status(500).json({error:'unexpected'});
    }
  });
}
