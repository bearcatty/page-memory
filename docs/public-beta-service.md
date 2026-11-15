# PB1 本地接收服务与运营页面

本地候选，未部署。Python ≥3.11标准库，无新增运行时依赖；网站/扩展默认不配置API。公开下载免登录，拒绝反馈/统计仍可使用本地核心。管理登录只供运营人员。公开协议v1见并行控制目录`shiye-control/public-beta-api.md`；扩展客户端由RD1负责，本候选不声称包含已集成的扩展0.4。

## 本地运行（合成数据）

```sh
# 数据/凭证目录必须在dist之外；不使用真实用户信息做测试。
mkdir -m 700 .local
python3 -m beta_service.ops --credentials .local/operators.json --user counter --role metrics
python3 -m beta_service.ops --credentials .local/operators.json --user reviewer --role feedback
BETA_API_BASE=/api/v1 npm run build:site
python3 -m beta_service.server --data-dir .local/data --credentials .local/operators.json --site-dir dist --port 8787
```

`http://127.0.0.1:8787/feedback/`匿名/自愿邮箱反馈；`/download/`可拒绝下载点击统计；`/ops/login`实际管理页面。扩展联调另加精确`--origin chrome-extension://<ID>`，不接受通配Origin。服务固定回环绑定，校验Host，拒绝任意外站Origin；不信任X-Forwarded-For。生产域名不用于本地试写。

公开POST JSON：`/api/v1/feedback`类别problem/suggestion/other、说明1..4000字、可选邮箱≤254、版本/平台、显式单独实例关联；服务提交成功才返回F-UUID，request_id同内容幂等，不同内容409。`/api/v1/events`只收consent_enabled/history_mode_enabled、版本、可选平台、实例UUID，每实例/类型计首次；批次1..8，事务写入。`/api/v1/download-clicks`仅版本/click_id，去重点击。schema_version=1；UUID v4；版本限0.3.2/0.4.0，平台mac/windows/linux/other。未知字段拒绝，无附件/任意metadata。拒绝客户端浏览URL/标题/正文/搜索词/累计本地记录数等字段；用户自由说明仍可能自行填隐私，页面明确提醒且限制长度。

客户端请求预算3秒，无同意不发，不回补；撤回清空待发/本地实例ID，已在途可能到达，既有服务记录不自动删除。网站仅download页独立同意点击，不产生持续追踪实例。反馈离线草稿在sessionStorage，未确认快照锁定原request_id，重载后重试同一内容。回执不是处理完成或邮箱验证，不自动发邮件。

## 运营保护与生命周期

凭证由本机交互getpass设置，≥16字，scrypt摘要/独立盐；配置0600，不进入dist/扩展包。metrics角色只看日期/版本事件及点击汇总；feedback角色单独看最近100条反馈/自愿邮箱/状态，可标new/triaged/resolved/rejected或明确确认删除。服务器端HTML转义/CSP禁止脚本/嵌入、no-store；没有后台JS或管理员前端key，无公开列表/反馈详情。反馈内容可能含私人信息，禁止复制到公开报告。

登录要求精确回环同源Origin；随机会话cookie HttpOnly/SameSite=Strict/Path=/ops，空闲30分钟或绝对8小时失效，重启失效；所有变更/登出POST+会话CSRF+精确同源Origin。登录限每来源5次/分钟；会话最多128。当前HTTP cookie只允许本机回环，**不作为公网HTTP管理方案**。更换密码/角色后重启服务，使旧会话失效；未配置凭证时后台404，无默认管理员。

反馈/指标分SQLite文件0600，私有目录0700；原始实例ID经私钥HMAC处理，不存硬件指纹/IP；反馈只显式关联。运行进程有两库权限，应用角色限制页面访问，**不是抵御主机root/服务进程被攻陷的数据库隔离**；OS/CLI可分别授予指标库和PII库读取，勿用整目录公开共享。无请求日志，不记录正文/邮箱/IP。内存限流最多2048来源路由键、全局120次/分，公开反馈5次/来源/分、其他30次；16并发、5秒socket超时、16KiB请求，反馈1万行/指标表各10万行/目录256MiB配额，满额503不伪造成功。维护每60秒清理90天前记录，SQLite secure_delete+WAL checkpoint；备份副本保留/删除需要单独操作，不能声称删除主库等于历史副本全部擦除。

CLI辅助（OS权限保护，输出不得进入dist）：

```sh
python3 -m beta_service.admin --db .local/data/metrics.sqlite3 metrics
python3 -m beta_service.admin --db .local/data/feedback.sqlite3 feedback --include-contact
python3 -m beta_service.admin --db .local/data/feedback.sqlite3 status F-UUID triaged
python3 -m beta_service.admin --db .local/data/feedback.sqlite3 delete F-UUID
```

## 验证

```sh
npm test
npm run check
python3 -m unittest discover -s beta_service/tests -v
BETA_API_BASE=/api/v1 npm run build:site
npm run check:site
node scripts/smoke-beta.mjs
# 交付产物回到默认关闭；上述启用仅用于回环联调。
npm run build:site
npm run check:site
node scripts/smoke-beta.mjs --disabled
```

smoke只启动回环Python/无头Chrome/临时合成数据，阻断非回环浏览器请求，不使用个人浏览器或邮箱；真实提交/回执丢失重试/离线/下载/管理登录越权与处理删除。Python测试覆盖并发幂等、严格白名单、实例关联、限流、权限/CSRF/过期/存储失败。独立QA及与RD1同一集成树的验证尚须另行收敛。

## 待CTO具体评审的生产提案（未执行）

复用H1已有2vCPU/8GiB、约93GiB可用磁盘证据，本轮未连接服务器复查。拟独立无登录服务身份、回环8787、数据`/var/lib/shiye-beta`0700、代码独立于静态`/srv/www`，systemd拟MemoryMax=512MiB/TasksMax=32、NoNewPrivileges、只写私有目录；256MiB应用配额及磁盘告警。不开新公网端口，不增加采购或外部服务。

仅在批准后为现有Caddy添加精确`/api/v1/*`反代，upstream Host固定127.0.0.1:8787、公开Origin精确shiye.app，**不暴露/ops**；后台通过SSH隧道转发同一8787访问，私有凭证手工置入，不进GitHub secrets日志/dist。进程不能信任任意X-Forwarded-For；目前反代会聚合为单来源限流，公网上线前需落实受信反代IP/限流策略、无正文/查询/原始IP访问日志、反滥用与请求上限复核。CORS不是鉴权，公开自报事件可伪造，不能算全部安装/人数或完整转化漏斗。

上线前需落实SQLite在线backup（两库分别一致快照，连同HMAC私钥/凭证独立加密）和异机加密保存、恢复演练、保留不超过90天/删除请求对备份的处理与恢复后重新清理、密钥授权范围/告警负责人。现无新备份服务，不宣称已做异机备份/恢复验收。静态默认构建仍关闭API；现有静态Actions不负责安装本服务，必须另审部署步骤。故障先关闭候选API配置/反代并恢复旧静态版本，不删PII库；数据库与后台独立保留供授权人员恢复。公开下载与插件本地核心不得依赖服务存活。

## 运营总览/备注/进展增量

登录默认进入`/ops/overview`：两角色都只看汇总，不含反馈文本/邮箱/备注；来源表标本地接收库最近样本时间与页面生成时刻，暂无样本不同于未连接。官网/扩展/反馈表示接收库已接通，不表示生产流量已开启；Cloudflare/商店/社交均未连接，没有伪造的零用户。`/ops/metrics`仍仅metrics角色、`/ops/feedback`仍仅feedback角色。工作台状态显示待处理/处理中/已回复（人工标记，不自动发信）/已归档，对应new/triaged/resolved/rejected；内部备注≤2000字，POST `/ops/note`表单csrf/id/note沿用同源/会话CSRF。受保护表单体上限24KiB以容纳中文URL编码；公开JSON仍16KiB。状态、备注均存服务端更新时间，90天按原提交时间到期，不因备注延长。旧PB1数据库自动添加note/updated_at列并保留原反馈/编号/请求ID；生产仍需先备份和另行授权。

`--progress-file .local/progress.json`可选；必须在dist外、0600、≤16KiB，人工脱敏审核后写入。缺失未配置显示未连接，格式/权限错误显示不可用；不读取BOARD/源码/对话、不扫描上传工作区。示例结构（手工核对后填真实时间/状态，不把示例当已完成证据）：

```json
{"schema_version":1,"updated_at":"2026-11-15T14:00:00+08:00","maintainer":"CTO手动核对","public_version":"0.3.2","goal":"放心关闭未读标签，并按时间与来源找回","milestones":[{"name":"首批公开体验本地候选","status":"in_progress"}],"board_ref":"shiye-control/BOARD.md"}
```

只收上述字段，可选board_url仅https且不含账号/查询/fragment，供管理员点击其明确维护的内部看板，不自动连接；board_ref只是受控相对文档引用。时间须带时区，里程碑最多12个、name≤120、status限planned/in_progress/blocked/done，目标≤500、维护来源≤80。不将任何进展JSON复制到dist；生产导入、维护人和远程访问留具体评审。

IDEM-EDGE修复：所有成功确认的event_id（含仅语义去重的duplicates）在指标库event_receipts记录payload摘要及接收时刻，与计数同事务。改变实例/类型/版本/平台重用已确认ID均409；同内容重试不增计数。该账表最多10万条，同90天保留/目录配额，满额503回滚整批；不保存原始实例或PII。旧本地库可从events回填已计数ID，旧版本未曾保存的语义去重ID无法追溯恢复；本服务尚未生产启用。公开v1字段/客户端配置不变。

本地备份/删除留账切片已实现，运行、演练和真实异机边界见[public-beta-backup.md](public-beta-backup.md)。这是可审本地能力，不取代生产来源代理/目标密钥/外部持久化收据与恢复验收。
