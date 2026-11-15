import {EN} from './i18n-en.js';
export const LANGUAGE_KEY = 'shiye-ui-language';
export function resolveLanguage(preference = 'auto', browserLanguage = globalThis.navigator?.language || 'en') {
  return preference === 'en' ? 'en' : preference === 'zh-CN' ? 'zh-CN' : /^zh(?:[-_]|$)/i.test(browserLanguage) ? 'zh-CN' : 'en';
}
const extensionContext = Boolean(globalThis.chrome?.runtime?.id);
let preference = 'auto';
let language = !extensionContext && globalThis.document ? document.documentElement.lang === 'en' ? 'en' : 'zh-CN' : resolveLanguage();
export const missingTranslations = new Set();
export function currentLanguage() { return language; }
// Call only with authored literals/template fragments, never user records or inputs.
export function translateAuthored(text, locale = language) {
  if (locale !== 'en') return String(text);
  return String(text).replace(/[^<>"'`{}$\n]*[\u3400-\u9fff][^<>"'`{}$\n]*/g, raw => {
    const key = raw.trim();
    let translated = EN[key];
    if (translated === undefined && /^© \d{4} /.test(key)) translated = key.replace(/^(© \d{4} )(.*)$/,(_,prefix,label)=>prefix+(EN[label] ?? label));
    if (translated === undefined && key.includes(' · ')) translated = key.split(' · ').map(part=>EN[part] ?? part).join(' · ');
    if (translated === undefined || /[\u3400-\u9fff]/.test(translated) && translated !== '简体中文') { missingTranslations.add(key); return raw; }
    return raw.replace(key, translated);
  }).replaceAll('「','“').replaceAll('」','”');
}
export const uiText = text => translateAuthored(text);
const knownEnglishMessages = new Map(Object.entries(EN).map(([source,english])=>[english,source]));
// Only for product-generated status/error fields, never user-entered content.
export function localizeMessage(text) { return language === 'zh-CN' ? knownEnglishMessages.get(text) ?? text : translateAuthored(text); }
export function uiHtml(strings, ...values) {
  return strings.reduce((result, raw, index) => result + translateAuthored(raw) + (index < values.length ? values[index] : ''), '');
}
export async function initLanguage() {
  try { preference = extensionContext ? (await chrome.storage.local.get(LANGUAGE_KEY))[LANGUAGE_KEY] || 'auto' : localStorage.getItem(LANGUAGE_KEY) || 'auto'; } catch {}
  language = extensionContext || !globalThis.document ? resolveLanguage(preference) : location.pathname.endsWith('/app.html') ? preference === 'auto' && document.documentElement.lang === 'en' ? 'en' : resolveLanguage(preference) : document.documentElement.lang === 'en' ? 'en' : 'zh-CN';
  return language;
}
export async function setLanguage(value) {
  if (!['auto','zh-CN','en'].includes(value)) throw new Error('Unsupported UI language');
  preference = value; language = resolveLanguage(value);
  if (extensionContext) await chrome.storage.local.set({[LANGUAGE_KEY]:value});
  else try { localStorage.setItem(LANGUAGE_KEY,value); } catch {}
  return language;
}
let initialTemplate;
function repaintPopupTemplate() {
  const template=initialTemplate;if(!template)return;
  template.root.documentElement.lang=language;
  for(const [node,text] of template.text)if(node.isConnected)node.nodeValue=translateAuthored(text);
  for(const [node,attr,text] of template.attributes)if(node.isConnected)node.setAttribute(attr,translateAuthored(text));
  template.root.title=translateAuthored(template.title);
  const selector=template.root.querySelector('[data-language-select]');if(selector)selector.value=preference;
}
function applyLanguageChange() {
  if (extensionContext) {
    if (document.getElementById('current-status')) { repaintPopupTemplate();document.dispatchEvent(new Event('shiye-language-change')); }
    else location.reload();
  } else {
    const path=location.pathname.replace(/^\/en(?=\/)/,'');location.href=(language==='en'?'/en':'')+path+location.search+location.hash;
  }
}
export function localizeInitialDocument(root = document) {
  // Snapshot authored nodes once, before any private records are rendered.
  const text=[],attributes=[],walker=root.createTreeWalker(root.body,NodeFilter.SHOW_TEXT);
  for(let node;(node=walker.nextNode());)if(!['SCRIPT','STYLE','CODE'].includes(node.parentElement?.tagName))text.push([node,node.nodeValue]);
  for(const node of root.querySelectorAll('[title],[placeholder],[aria-label],[alt]'))for(const attr of ['title','placeholder','aria-label','alt'])if(node.hasAttribute(attr))attributes.push([node,attr,node.getAttribute(attr)]);
  initialTemplate={root,text,attributes,title:root.title};repaintPopupTemplate();
  const selector=root.querySelector('[data-language-select]');
  if(selector)selector.addEventListener('change',async()=>{await setLanguage(selector.value);applyLanguageChange();});
}
export function formatLocalDate(time, full = false) {
  if (!Number.isFinite(time) || Math.abs(time) >= 8640000000000000) return uiText('时间未知');
  return new Intl.DateTimeFormat(language,{month:'short',day:'numeric',...(full?{year:'numeric',hour:'2-digit',minute:'2-digit'}:{})}).format(time);
}
if (extensionContext) {
  void initLanguage();
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if(area!=='local' || !changes[LANGUAGE_KEY])return;
    const next=changes[LANGUAGE_KEY].newValue || 'auto',changed=next!==preference;preference=next;
    // Do not reload another library tab or disturb its unsent inputs. It adopts
    // the saved preference on reopen; workers and open popups can update safely.
    if(globalThis.document && !document.getElementById('current-status'))return;
    language=resolveLanguage(preference);
    if(changed && globalThis.document && document.documentElement.lang!==language)applyLanguageChange();
  });
}
