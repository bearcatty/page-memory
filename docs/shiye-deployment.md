# 将官网托管到 shiye.app

## 正式发布：GitHub Actions → Hostinger VPS

正式网站 https://shiye.app/ 托管在 VPS `<VPS_ORIGIN_IP>`，Cloudflare 提供 DNS 代理与 Full (strict) 加密。代码仓库是 `bearcatty/page-memory`。

日常发布：创建分支 → 提交代码 → 打开 PR → 检查通过 → 合并到 `main`。`Quality and website deployment` 工作流会执行依赖审计、扩展检查、测试、官网构建与站点检查，只部署同一次构建的 `dist/` 产物。分支推送和 PR 只做检查，不接触正式环境。较旧的 main 构建不会覆盖较新的 main 提交。

- 流水线：`.github/workflows/quality.yml`。
- 发布记录：https://github.com/bearcatty/page-memory/actions/workflows/quality.yml 。成功运行的 Summary 显示 release ID；生产环境记录见仓库 Deployments。
- 重新发布：在上述工作流选择 **Run workflow → main**，重新构建当前 main。
- 手动回滚：打开 **Roll back website** 工作流，选择 main，填入此前成功发布的完整 release ID。仅能恢复 VPS 仍保留的版本。回滚不会改变 Git 历史；下次 main 发布仍部署 main 的内容。
- 首次接入前的原始目录 `20261114T031431Z-5c180e3` 不符合新 ID 格式；接入时另保留一份带校验清单的基线版本供回滚，基线 ID 为 `20261114T031431Z-5c180e3ac7a43048a7e0bdb19299388df800b666-0-0`。

部署使用 `production` 环境，仅允许 main 分支；没有额外人工审批。环境内保存 `SHIYE_SSH_KEY` secret，以及 `SHIYE_SSH_HOST`、`SHIYE_SSH_KNOWN_HOSTS` variables。密钥为本项目专用，与管理员 SSH 私钥无关；SSH 主机公钥已固定，服务器重装或换机时先核验再更新 variable。

服务器通过专用 `shiye-deploy` 账号和 forced command 接收上传，无法开通用 shell、端口转发或运行上传的代码。root 管理的 `/usr/local/sbin/shiye-deploy` 仅接受 `publish <release-id>` 或 `rollback <release-id>`，对应源码在 `ops/shiye/`。流水线不会更新这个 root 脚本；修改部署协议后须由管理员审阅并安装到服务器。

发布会拒绝压缩包中的链接、设备及路径穿越，核对每个文件的 SHA-256，再安装到 `/srv/www/shiye.app/releases/<release-id>`。Caddy 配置在一次 reload 中绑定本次产物目录和 `_headers` 安全策略，避免内容与 CSP hash 混用。只有源站及 Cloudflare 公网的页面、404、ZIP 校验和跳转都通过，才更新 `current`；验证或 reload 失败时恢复旧配置和目录。工作流和服务器文件锁避免并发切换。当前资源没有哈希文件名，因此 Caddy 为所有响应设置 `Cache-Control: no-cache, no-transform`，让浏览器与 CDN 在复用前重新验证，并禁止边缘改写正文；首次迁移时清除旧 CDN 缓存。新增反馈邮箱曾触发 Cloudflare 邮箱混淆，改写 mailto 并注入解码脚本，使公网 SHA-256 校验失败；`no-transform` 保留发布字节与 CSP 的一致性，不需要关闭完整性检查。

版本目录目前保留供回滚，不自动删除；管理员定期检查磁盘，在确认不再需要后清理旧目录，始终保留当前版本及可用回滚版本。没有修改过的旧静态资源不会引入新依赖，但多文件页面的在途请求仍可能跨越发布时间；后续可为资源增加内容哈希来进一步改进。

工作流保留部署 tar 14 天。不要将私钥、仓库源码或扩展用户本地数据上传到网站目录。

首次配置或换服务器时，由管理员将 `ops/shiye/` 文件放入受保护目录并运行 `install.sh`，再将专用公钥写入该账号的 `authorized_keys`，使用 `restrict,command="/usr/local/bin/shiye-deploy-entry"` 限制。该文件及 home/.ssh 由 root 管理，私钥仅写入 GitHub 的 production secret。

## 构建产物

```bash
npm ci
npm run build:site
npm run check:site
```

部署目录为 **`dist/`**，不要部署项目根目录或 `extension/`。目录包含首页、下载、入口指引、演示、帮助、隐私、404、资源、扩展 ZIP 与校验文件。

开发预览：`npm run preview:site`，地址 `http://127.0.0.1:4174`。

## 推荐静态托管配置

Cloudflare Pages 等支持干净目录 URL 和 `_headers` 的静态托管即可，无需 Node 常驻后端：

- 构建命令：`npm run build:site`
- 输出目录：`dist`
- Node：22 或更新
- 正式域名：`shiye.app`
- 可选 www：在托管服务中将 `www.shiye.app` 301 到主域
- 404：使用产物 `404.html`，返回404状态；不要把所有路径重写到首页
- TLS：启用服务提供的 HTTPS，HTTP 重定向到 HTTPS

DNS与域名绑定需在选定托管服务后按其返回的记录配置；本次代码工作没有改动任何 DNS。

官网页面无需后端、账号、密钥或外部数据库。网站构建从已核验的扩展源生成 ZIP，不依赖尚未存在的商店条目。

## 自托管 Nginx

```nginx
server {
    listen 443 ssl;
    server_name shiye.app;
    root /var/www/shiye/dist;
    index index.html;
    # 配置自己的 TLS certificate / certificate_key
    location / { try_files $uri $uri/ =404; }
    error_page 404 /404.html;
    location = /404.html { internal; }
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
}
```

将产物 `_headers` 中的 CSP 转为 `add_header Content-Security-Policy ... always;`。JSON-LD hash 随内容变化而变化，要使用当前构建产物里的值。不要直接照抄旧 hash。

## 商店上线后

在 `website/config.json` 的 `chromeStoreUrl` 填入真实商店链接，重新构建；下载页将优先显示商店安装入口。未配置时提供真实开发版 ZIP 和安装流程，明确未上架状态。无需修改全站多个按钮。

## 子目录托管

如先放在 GitHub Pages 项目路径：

```bash
SITE_BASE_PATH=/page-memory/ npm run build:site
```

构建会改写站内绝对链接与资源路径。生产 `shiye.app` 使用默认 `/`，不需要任何域名源码替换。

## 上线检查

- 首页直接介绍产品，不跳隐私或演示管理页。
- 所有干净路由可直接访问与刷新，下载返回 ZIP，不是 HTML fallback。
- `/app/` 明确指引进入本机扩展；演示明确区分，不显示“已读取私人知识库”。
- SSL 正常；www 和 HTTP 按策略重定向；未知页面返回404。
- 检查托管是否真实应用 `_headers`，资源缓存不使用 immutable（尚未哈希命名）。
- 商店链接、产品能力与实际发布状态保持一致。

## 官网对外信息

官网不展示 GitHub、Issues、更新记录或仓库地址。现有用户反馈为 mailto 邮件入口，由用户在邮件应用确认发送；未来站内表单与账号系统是独立后续规划，见网站架构文档。删除这些链接不改变源仓库本身的公开状态。

## Hostinger + Cloudflare Web Analytics

网站仍托管在 Hostinger，无需迁移 DNS。Cloudflare 登录后在 Web Analytics 添加 `shiye.app`，复制32位站点 token（不是账户 API Token）。将其填入 `website/config.json` 的 `cloudflareWebAnalyticsToken`，或在构建时提供环境变量 `CLOUDFLARE_WEB_ANALYTICS_TOKEN`。

- token 为空：不启用统计，也不允许外部统计域名。
- token 已配置：只对首页、下载、帮助、隐私页面插入统计加载器。
- 加载器核对正式 HTTPS 主机名。localhost、其他预览域名、demo 工作区与扩展不发送统计。
- 生成的官网隐私说明会随开关更新，插件原有本机隐私说明不被改成云端采集。
- 生成的 `.htaccess` 将 CSP 同步提供给 Hostinger Apache/LiteSpeed；`_headers` 用于支持该格式的其他平台。

```bash
npm run package:site
```

Hostinger 的文件管理器中，先备份现有文件及 `.htaccess`，再上传 `artifacts/shiye-website.zip` 并解压到目标域名 `public_html`。如果已有 WordPress/路由规则，不要覆盖原 `.htaccess`；合并生成文件中的 Header 段。此项目是静态站点，没有需要保留的 CMS 重写规则时可使用生成的配置。

发布后在浏览器 Network 检查 `beacon.min.js` 加载及 `cloudflareinsights.com/cdn-cgi/rum` 上报，再在 Cloudflare 面板核对站点数据。广告拦截器会影响统计，下载点击/成功安装等转化尚未由本次基础流量统计实现。

Cloudflare 账户未登录或未取得真实站点 token 时，只能完成代码准备，不能宣称流量监控已生效。
