// Authored public website copy only; never translates extension/user records.
import {translateAuthored} from '../extension/i18n.js';
const copy = new Map([
  ['没读完的标签，<br>关掉后也能<span class="accent underline">找回。</span>', 'Save unread tabs.<br>Close them and <span class="accent underline">find them later.</span>'],
  ['主动开启历史标签，收下当前和后续标签的链接与标题。', 'Opt into tab memory to keep links and titles from current and future tabs.'],
  ['关闭后按域名、日期或待处理状态找回；浏览记录仅存本机，无需账号。正文保存另行选择。', 'Find them after closing by domain, date or pending status. Local-first by default with no account needed; optional Google sign-in adds free 100-page cloud sync.'],
  ['默认 100% 在本机保存正文与索引，不登录不上传；如需跨设备使用，可按需通过 Google 登录免费同步最多 100 条网页。你可以随时暂停、排除网站、退出登录或导出 JSON 备份。', '100% local by default with zero uploads. If you want cross-device sync, optionally sign in with Google to sync up to 100 pages for free. Pause, exclude domains, sign out, or export JSON anytime.'],
  ['默认零账号无限本地保存', 'Unlimited local use, no account required'],
  ['可选 Google 登录免费同步 100 页', 'Optional Google sign-in: 100 free cloud-synced pages'],
  ['摘要和搜索使用云端 AI 吗？支持云同步吗？', 'Does search use cloud AI? Is cloud sync supported?'],
  ['当前版本使用本地正文摘录和关键词匹配，支持中文片段与英文拼写容错（不含云端大模型问答）。跨设备同步支持按需通过 Google 登录免费同步最多 100 条网页（含正文与标签）；不登录则完全本地运行。', 'Search and summaries run 100% locally (no cloud LLM). For cross-device use, you can optionally sign in with Google to sync up to 100 pages (full text and tags) for free; without signing in, everything stays strictly on your device.'],
  ['如需跨设备同步，可在「设置与数据」中按需使用 Google 登录免费同步最多 100 条网页（含正文与标签）；不登录时完全本地运行，卸载扩展前请先导出 JSON 备份。', 'Need cross-device sync? Optionally sign in with Google in Settings & Data to sync up to 100 pages (full text & tags) for free. Without signing in, everything stays local—export a JSON backup before uninstalling.'],
  ['◉ 浏览记录仅存本机', '◉ Browsing records stay local'],
  ['◇ 标签记录需主动开启', '◇ Tab memory is opt-in'],
  ['两种保存模式对比', 'Compare two saving modes'],
  ['记住标签链接', 'Remember tab links'],
  ['默认关闭，主动开启 · 仅记链接，不需全站正文权限', 'Off by default (opt-in) · Links only, no full-site text permission'],
  ['示例：放心关掉 40 个未读标签，次日按域名或日期找回。', 'Example: close 40 unread tabs guilt-free and find links by domain or date later.'],
  ['保存网页正文', 'Save page text'],
  ['默认点击保存 · 自动提取正文需另行授权网站访问', 'Click-to-save by default · Auto-capture requires optional site access'],
  ['示例：忘了标题，输入正文里记得的一个短词即可高亮找回。', 'Example: forgot the title? Search any remembered phrase with instant highlights.'],
]);
export function localizeSite(html, language) {
  if (language !== 'en') return html;
  for (const [zh, en] of copy) html = html.replaceAll(zh, en);
  return translateAuthored(html, 'en');
}
export const metadata = {
  '': {
    'zh-CN': ['未读标签，关后找回', '拾页 Chrome 扩展：主动开启后，本机保存当前和后续标签的链接与标题，关闭后按域名、日期和待处理状态找回。无需账号；正文保存另行选择。'],
    en: ['Save unread tabs. Close and find them later.', 'Opt into Shiye tab memory to save links and titles locally. Find closed tabs by domain, date or pending status. No account needed; page text is a separate choice.'],
  },
  download: {
    'zh-CN': ['下载与安装 Chrome 扩展', '从官方 Chrome 商店安装拾页，主动开启标签记录，关闭后找回链接；正文保存另行选择。原 ZIP 保留为备用安装方式。'],
    en: ['Download and install the Chrome extension', 'Install Shiye from the Chrome Web Store. Opt into local tab memory, close tabs and find links later. Page text is a separate choice; ZIP remains a fallback.'],
  },
  help: {
    'zh-CN': ['使用帮助：标签找回、权限与备份', '了解拾页如何主动开启未读标签记录、关闭后找回、控制正文权限、暂停和排除，以及本机备份、迁移与问题排查。'],
    en: ['Help: tab memory, permissions and backups', 'Learn to enable tab memory, find closed tabs, control page-text permissions, pause saving, exclude sites and back up or migrate local records.'],
  },
  privacy: {
    'zh-CN': ['隐私政策：本机记录与自愿联网', '了解拾页本机浏览记录、标签元数据、正文权限、暂停与删除边界，以及自愿反馈、经同意的统计和网站访问统计。'],
    en: ['Privacy: local records and optional network use', 'Understand local browsing records, tab metadata, text permissions, deletion limits, voluntary feedback, consented extension statistics and website analytics.'],
  },
};
