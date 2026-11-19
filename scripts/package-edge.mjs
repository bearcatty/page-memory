// Internal preparation only; no upload, account creation or remote requests.
import {cp,mkdtemp,rm,readdir,readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),scratch=await mkdtemp(resolve(tmpdir(),'shiye-edge-package-'));
try {
 const ext=resolve(scratch,'extension');await cp(resolve(root,'extension'),ext,{recursive:true});
 const manifest=JSON.parse(await readFile(resolve(ext,'manifest.json'),'utf8'));
 delete manifest.update_url;delete manifest.key;
 if(manifest.host_permissions?.length||manifest.content_scripts?.length)throw Error('Default host access is forbidden');
 await writeFile(resolve(ext,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
 const branded=[];
 // Only authored source files change; no user data or private library is accessed.
 for(const file of await readdir(ext))if(/\.(?:js|html)$/.test(file)){
  const path=resolve(ext,file),text=await readFile(path,'utf8'),next=text.replaceAll('Chrome','Microsoft Edge');
  if(next!==text){await writeFile(path,next);branded.push(file);}
 }
 for(const locale of await readdir(resolve(ext,'_locales'))){
  const path=resolve(ext,'_locales',locale,'messages.json'),text=await readFile(path,'utf8');await writeFile(path,text.replaceAll('Chrome','Microsoft Edge'));
 }
 const config=await readFile(resolve(ext,'beta-config.js'),'utf8');if(!/BETA_API_BASE\s*=\s*["']{2}/.test(config))throw Error('API must remain unconfigured');
 const out=resolve(root,'artifacts');await mkdir(out,{recursive:true});const target=resolve(out,`shiye-edge-${manifest.version}-internal.zip`);await rm(target,{force:true});
 execFileSync('/usr/bin/zip',['-qr',target,'.','-x','fixtures/*','*.DS_Store'],{cwd:ext});
 const report={at:new Date().toISOString(),version:manifest.version,sourceCommit:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),sourceDirty:Boolean(execFileSync('git',['status','--porcelain','--untracked-files=no'],{cwd:root,encoding:'utf8'}).trim()),file:target,sha256:createHash('sha256').update(await readFile(target)).digest('hex'),brandedFiles:branded,defaultHostOrigins:[],extensionApiBase:'',browser:'Microsoft Edge',edgeRuntimeTested:false,limitation:'No existing Edge binary found; no software installed. Static/internal Chromium checks are not Edge certification or Edge runtime evidence.',uploaded:false,registered:false};await writeFile(target+'.json',JSON.stringify(report,null,2)+'\n');console.log(report);
}finally{await rm(scratch,{recursive:true,force:true});}
