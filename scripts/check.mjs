import {readFile, access, cp, mkdir, readdir} from "node:fs/promises";
import {resolve, dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
await mkdir(resolve(root, "extension/vendor"), {recursive: true});
await cp(resolve(root, "node_modules/@mozilla/readability/Readability.js"), resolve(root, "extension/vendor/Readability.js"));
await cp(resolve(root, "node_modules/@mozilla/readability/LICENSE.md"), resolve(root, "extension/vendor/LICENSE-Readability.md"));

const manifest = JSON.parse(await readFile(resolve(root, "extension/manifest.json"), "utf8"));
if (manifest.host_permissions?.length) {
  throw new Error("合规要求：不得在 manifest 中默认声明 host_permissions；全站访问只能走 optional_host_permissions。");
}
if (manifest.content_scripts?.length) {
  throw new Error("合规要求：不得默认注册全站 content_scripts；改为 activeTab / 可选权限后的编程注入。");
}

const paths = [
  manifest.background.service_worker,
  manifest.action.default_popup,
  ...Object.values(manifest.icons),
  "capture.js",
  "vendor/Readability.js",
];
for (const path of paths) await access(resolve(root, "extension", path));
for (const name of await readdir(resolve(root, "extension"))) {
  if (name.endsWith(".js")) execFileSync(process.execPath, ["--check", resolve(root, "extension", name)]);
}
console.log("✓ Manifest V3 引用完整，默认无全站权限，JavaScript 语法通过，Readability 已打包。");

if (manifest.default_locale) {
  for (const locale of await readdir(resolve(root,'extension/_locales'))) {
    const messages=JSON.parse(await readFile(resolve(root,'extension/_locales',locale,'messages.json'),'utf8'));
    for (const key of ['extensionName','extensionDescription','actionTitle']) if (!messages[key]?.message) throw new Error(`Missing ${locale}.${key}`);
    if ([...messages.extensionName.message].length>75) throw new Error(`Manifest name exceeds75 characters: ${locale}`);
    if ([...messages.extensionDescription.message].length>132) throw new Error(`Manifest description exceeds132 characters: ${locale}`);
  }
}
