# 0.4.0 本地候选：历史标签收件箱

P0：用户主动开启后收下当前/后续普通 HTTP(S) 标签（含后台未激活页）的元数据，关闭后本机召回、统一URL条目、明确待处理/已处理、单个重开。正文仍需既有合法权限，仅链接不会冒报正文。不会追溯安装前关闭历史，不主动加载或激活后台页。

存储延用 IDB v2：pages 新增 tabMemory，mergeCapture 保留它；已有正文与整理无损。Chrome storage.session 存当前标签的导航事件标识以跨 worker 暂停去重；首次开启已有标签仅知收下时间，后续记录打开线索，不推断阅读。只保存可靠父标签线索；后续导航不伪造原来源。最多32条线索，首/最近时间另保留。

全局暂停、排除、隐身、删除均适用。清空保留最小URL停止记录标记并暂停，恢复后旧开标签不回填；明确重新收下/手动保存可恢复。JSON v2 备份含元数据/状态，兼容v1并跳过已有记录，不迁移设置和权限。

检查：npm test、check、build:site/check:site；HEADLESS=1 npm run smoke:tabs；原有正文 smoke。证据以内部 rd1-040-delivery.md 为准。升级用例仅证同路径/profile数据与设置保留，不冒称原生重载/新后台激活通过。原生工具栏/权限手势未验；所有测试均隔离headless。

P1 每日接续提醒不阻塞本版P0；本轮不新增标签提醒或账号/同步。公开体验反馈客户端按独立PB1增量交付，默认关闭且需独立同意，不上传浏览内容。

API依据：[Chrome tabs](https://developer.chrome.com/docs/extensions/reference/api/tabs)、[storage.session](https://developer.chrome.com/docs/extensions/reference/api/storage)。

QA核心checkpoint修复：清空抑制当时仍开而未入库的URL（持久指纹、不留新URL原文）；真实opener晚到时只补同一打开事件来源、不增加次数，后续导航仍不猜来源。PB1接口/独立同意/匿名反馈/有界离线队列已加客户端，API默认未配置。最终验证以内部单一候选交付记录为准。
