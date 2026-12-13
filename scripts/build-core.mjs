import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {root} from './toolchain.mjs';

const engine = process.argv[2] ?? process.env.JIANSHI_ENGINE ?? 'typescript';
if (!['typescript','cangjie'].includes(engine)) throw new Error('UNKNOWN_ENGINE');
if (engine === 'cangjie') await import('./build-cangjie.mjs');
else {
  if (!existsSync(resolve(root,'packages/contracts/dist/types.d.ts'))) {
    const build = spawnSync(process.execPath,['node_modules/typescript/bin/tsc','-p','packages/contracts/tsconfig.json'],{
      cwd:root,windowsHide:true,stdio:'inherit',timeout:120000
    });
    if (build.error) throw build.error;
    if (build.status !== 0) throw new Error('CONTRACT_BUILD_FAILED');
  }
  const result = spawnSync(process.execPath,['node_modules/typescript/bin/tsc','-p','apps/core/tsconfig.json'],{
    cwd:root,windowsHide:true,stdio:'inherit',timeout:120000
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
