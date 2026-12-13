import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import type {Express} from 'express';
import {Ajv2020} from 'ajv/dist/2020.js';
import type {RunRecord} from './replay.js';
import {validId} from './artifacts/store.js';

type Intent = {revision: number; flow:'submit'|'edit'; checks:string[]};
const choices = {submit:['save-rule','duplicate-rule','permission-rule'],edit:['title-update-rule']};
const check = new Ajv2020({ownProperties:true}).compile<Intent>({
  type:'object',additionalProperties:false,required:['revision','flow','checks'],
  properties:{
    revision:{type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER-1},
    flow:{enum:['submit','edit']},
    checks:{type:'array',maxItems:3,uniqueItems:true,items:{type:'string',enum:Object.values(choices).flat()}}
  }
});

// Drafts are suggestions only. No credential, authorization, template or assertion
// is ever read from this database by the executor. Original evidence is immutable.
export class Workspace {
  private database?: DatabaseSync;
  constructor(private readonly directory:string) {}
  private get db() {
    if (!this.database) {
      const db = new DatabaseSync(join(this.directory,'workspace.sqlite'));
      try {
        db.exec(`
          PRAGMA busy_timeout = 2000;
          CREATE TABLE IF NOT EXISTS intent (
            project TEXT PRIMARY KEY, revision INTEGER NOT NULL, flow TEXT NOT NULL, checks TEXT NOT NULL
          ) STRICT;
          CREATE TABLE IF NOT EXISTS history (
            id TEXT PRIMARY KEY, project TEXT NOT NULL, parent TEXT, flow TEXT NOT NULL,
            started TEXT NOT NULL, status TEXT NOT NULL, issues INTEGER NOT NULL
          ) STRICT;
          CREATE INDEX IF NOT EXISTS history_by_project ON history(project,started DESC);
        `);
        this.database = db;
      } catch (e) {db.close();throw e;}
    }
    return this.database;
  }
  read(id:string): Intent {
    validId(id);
    const row = this.db.prepare('SELECT revision,flow,checks FROM intent WHERE project=?').get(id);
    if (!row) return {revision:0,flow:'submit',checks:[]};
    const intent = {...row,checks:JSON.parse(String(row.checks))};
    if (!check(intent) || !intent.checks.every(k=>choices[intent.flow].includes(k))) throw new Error('INVALID_INTENT');
    return intent;
  }
  save(id:string, value:unknown): Intent {
    validId(id);
    if (!check(value) || !value.checks.every(k=>choices[value.flow].includes(k))) throw new Error('INVALID_INTENT');
    const args = [value.flow,JSON.stringify(value.checks),id] as const;
    const result = value.revision === 0
      ? this.db.prepare('INSERT OR IGNORE INTO intent(flow,checks,project,revision) VALUES (?,?,?,1)').run(...args)
      : this.db.prepare('UPDATE intent SET flow=?,checks=?,revision=revision+1 WHERE project=? AND revision=?').run(...args,value.revision);
    if (result.changes !== 1) throw new Error('INTENT_CONFLICT');
    return {...value,revision:value.revision+1};
  }
  // A rebuildable, project-local search index. Only expose rows still present in
  // the verified artifact set; uncommitted and interrupted records stay in the UI feed.
  history(id:string,runs:RunRecord[],term:string) {
    validId(id);
    const db = this.db;
    const upsert = db.prepare(`INSERT INTO history (id,project,parent,flow,started,status,issues) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET parent=excluded.parent,flow=excluded.flow,started=excluded.started,status=excluded.status,issues=excluded.issues
      WHERE history.project=excluded.project AND (history.status<>excluded.status OR history.issues<>excluded.issues OR
        history.flow<>excluded.flow OR history.started<>excluded.started OR history.parent IS NOT excluded.parent)`);
    const ids = new Set<string>();
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const run of runs) {
        if (run.projectId !== id || run.status === 'running' || run.status === 'interrupted') continue;
        ids.add(run.id);
        upsert.run(run.id,id,run.parentRunId??null,run.flow.title,run.startedAt,run.status,
          run.checks.filter(c=>c.verdicts.some(v=>v.status==='fail')).length);
      }
      db.exec('COMMIT');
    } catch(e) {db.exec('ROLLBACK');throw e;}
    return db.prepare(`SELECT id, parent, flow, started, status, issues FROM history WHERE project=? AND
      (instr(lower(flow),lower(?)) OR instr(lower(id),lower(?)) OR instr(lower(parent),lower(?))) ORDER BY started DESC,id`)
      .all(id,term,term,term).filter(row=>ids.has(String(row.id)));
  }
  close() {this.database?.close(); this.database=undefined;}
}

export function mountWorkspace(app:Express, directory:string, projectExists:(id:string)=>Promise<void>, runs:()=>Promise<RunRecord[]>) {
  const db = new Workspace(directory);
  app.get('/api/projects/:id/intent',async(req,res)=>{
    await projectExists(req.params.id);
    res.json(db.read(req.params.id));
  });
  app.post('/api/projects/:id/intent',async(req,res)=>{
    await projectExists(req.params.id);
    res.json(db.save(req.params.id,req.body));
  });
  app.get('/api/projects/:id/history',async(req,res)=>{
    await projectExists(req.params.id);
    const term = req.query.q??'';
    if(typeof term !== 'string'||term.length>100)throw new Error('INVALID_SEARCH');
    res.json(db.history(req.params.id,await runs(),term.trim()));
  });
  return db;
}
