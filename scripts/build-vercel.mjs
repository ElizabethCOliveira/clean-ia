import fs from 'node:fs';
import { build } from 'esbuild';
const output = '.vercel/output';
const fn = `${output}/functions/backend.func`;
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(fn, { recursive: true });
await build({
  stdin: { contents: "import { createApp } from './app.ts'; export default createApp();", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', target: 'node22', format: 'esm',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  outfile: `${fn}/index.mjs`,
});
fs.cpSync('public', `${fn}/public`, { recursive: true });
fs.cpSync('dist', `${output}/static`, { recursive: true });
fs.writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({runtime:'nodejs22.x', handler:'index.mjs', launcherType:'Nodejs', maxDuration:120}));
fs.writeFileSync(`${output}/config.json`, JSON.stringify({version:3, routes:[{src:'/api(?:/.*)?',dest:'/backend'},{handle:'filesystem'},{src:'/.*',dest:'/index.html'}]}));
console.log('Frontend e backend preparados para o Vercel.');
