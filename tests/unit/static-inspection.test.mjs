import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import ts from 'typescript';

test('static inspection loads only the declared runtime file for each local symbol check',async t=>{
  const files=[];
  t.mock.module('typescript',{exports:{default:{...ts,createProgram(names,options){
    const program=ts.createProgram(names,options);
    files.push(program.getSourceFiles().map(file=>resolve(file.fileName)));
    return program;
  }}}});
  const {inspectProject}=await import('../../apps/host/dist/projects/inspect.js');
  const root=resolve('samples/ticket');
  const project=await inspectProject(root);
  assert.equal(project.supported,true);
  assert.ok(files.some(group=>group.includes(resolve(root,'src/db.ts'))));
  for(const group of files)assert.equal(group.length,1,'unrelated declarations in local analysis: '+group.join(', '));
});
