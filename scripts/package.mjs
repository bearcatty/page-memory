import {execFileSync} from "node:child_process";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {mkdir, rm, readFile, writeFile, mkdtemp, cp} from "node:fs/promises";
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {buildProfile} from './build-profile.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const profile = buildProfile();
execFileSync(process.execPath, [resolve(root, "scripts/check.mjs")], {stdio: "inherit"});
await mkdir(resolve(root, "artifacts"), {recursive: true});
const manifest = JSON.parse(await readFile(resolve(root, "extension/manifest.json"), "utf8"));
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], {cwd:root, encoding:'utf8'}).trim();
const dirty = Boolean(execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {cwd:root,encoding:'utf8'}).trim());
const name = `page-memory-${manifest.version}${profile.suffix}.zip`;
const target = resolve(root, 'artifacts', name);
const scratch = await mkdtemp(resolve(tmpdir(), 'shiye-package-'));
try {
  const extension = resolve(scratch, 'extension');
  await cp(resolve(root, 'extension'), extension, {recursive:true});
  if (profile.enabled) {
    // A dedicated public-unpacked identity; never write this key to the store/source manifest.
    if (manifest.key && manifest.key !== profile.key) throw new Error('Source/store identity exists: explicit separate distribution review required');
    await writeFile(resolve(extension, 'manifest.json'), JSON.stringify({...manifest, key:profile.key}, null, 2)+'\n');
    await writeFile(resolve(extension, 'beta-config.js'), `export const BETA_API_BASE = ${JSON.stringify(profile.apiOrigin)};\n`);
  }
  await rm(target, {force:true});
  execFileSync('/usr/bin/zip', ['-qr', target, '.', '-x', 'fixtures/*', '*.DS_Store'], {cwd:extension});
  const sha256 = createHash('sha256').update(await readFile(target)).digest('hex');
  await writeFile(`${target}.json`, JSON.stringify({sourceCommit, dirty, profile:profile.name, version:manifest.version, file:name, sha256, extensionId:profile.enabled ? profile.extensionId : null, extensionApiBase:profile.enabled ? profile.apiOrigin : '', websiteApiBase:profile.enabled ? profile.websiteApiBase : null, statisticsDefault:false}, null, 2)+'\n');
} finally { await rm(scratch, {recursive:true, force:true}); }
console.log(target);
