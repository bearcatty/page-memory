import {buildProfile} from "./build-profile.mjs";
import {readdir, readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {resolve, relative} from 'node:path';
const profile = buildProfile();
const root = resolve(profile.output);
const manifest = {};
async function walk(dir) {
  for (const entry of await readdir(dir, {withFileTypes: true})) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (entry.isFile()) {
      const name = relative(root, path).split('\\').join('/');
      if (name !== 'deploy-manifest.json') manifest[name] = createHash('sha256').update(await readFile(path)).digest('hex');
    } else throw new Error(`Unsupported file: ${path}`);
  }
}
await walk(root);
await writeFile(resolve(root, 'deploy-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
execFileSync('tar', ['-C', root, '-cf', `artifacts/shiye-deploy${profile.suffix}.tar`, '.'], {stdio: 'inherit'});
console.log(`Bundled ${Object.keys(manifest).length} site files with SHA-256 manifest`);
