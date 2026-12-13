import {mkdir,readFile,writeFile,readdir} from 'node:fs/promises';
import {join,relative,dirname} from 'node:path';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup as render} from 'react-dom/server';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';

// A fresh cache per render keeps one test's saved projects from changing another.
export function renderToStaticMarkup(element){
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  try{return render(React.createElement(QueryClientProvider,{client},element));}
  finally{client.clear();}
}

// SSR exercises the real JSX and class names. Vite and Edge separately check styling and layout.
export async function transpileUi(source,output,directory=source){
  for(const entry of await readdir(directory,{withFileTypes:true})){
    const path=join(directory,entry.name);
    if(entry.isDirectory()){await transpileUi(source,output,path);continue;}
    if(!/\.(?:tsx?|css)$/.test(entry.name)||entry.name.endsWith('.d.ts'))continue;
    const destination=join(output,relative(source,path).replace(/\.tsx?$/,'')+'.mjs');
    await mkdir(dirname(destination),{recursive:true});
    const raw=await readFile(path,'utf8');
    if(entry.name.endsWith('.css')){
      const names=[...raw.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map(m=>[m[1],m[1]]);
      await writeFile(destination,'export default '+JSON.stringify(Object.fromEntries(names))+';');
      continue;
    }
    const compiled=ts.transpileModule(raw,{compilerOptions:{
      module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2023,jsx:ts.JsxEmit.ReactJSX
    }}).outputText.replace(/(from\s+|import\s*)(['"])(\.\.?\/[^'"]+)\2/g,(_,prefix,q,spec)=>prefix+q+spec.replace(/\.tsx?$/,'')+'.mjs'+q);
    await writeFile(destination,compiled);
  }
}
