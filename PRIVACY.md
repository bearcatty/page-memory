# 拾页（Page Memory）隐私政策

生效日期：2026-11-15

正式网页版（提交 Chrome Web Store 时使用）：
[https://cdn.jsdelivr.net/gh/bearcatty/page-memory@main/privacy.html](https://cdn.jsdelivr.net/gh/bearcatty/page-memory@main/privacy.html)

备用（若已启用 GitHub Pages）：
[https://bearcatty.github.io/page-memory/privacy.html](https://bearcatty.github.io/page-memory/privacy.html)

## 摘要

- 默认模式：只有你点击扩展时，才读取并保存**当前标签页**。
- 可选模式：你可主动开启「所有网站自动记录」；可随时关闭。
- 数据只保存在本机浏览器；当前版本不上云、不建账号、不卖数据。
- 正文提取在本地完成（Mozilla Readability），检索在本地 Worker 执行。
- 页面已经展示的私人信息可能被保存；表单移除不能保证识别所有敏感内容，请自行排除网站。
- 删除单条记录会保留 URL 停止记录标记，阻止自动重新收录；手动保存或导入可恢复。清空会删除内容并暂停两种保存，保留最小 URL 停止标记防止在开标签自动回填；明确重新收下当前标签可恢复。

完整条款见 `privacy.html`。

- 历史标签默认关闭；主动开启后收下当前/后续普通 HTTP(S) 标签的 URL、标题、打开时间、最多32条打开线索和处理状态，含后台未激活标签。只用已有 tabs 元数据，不激活、加载或提取后台正文，不追溯安装前已关闭历史。
- 来源仅在有可靠父标签关系时保存其 URL/标题，否则未知；打开不等于已读，仅用户明确标为已处理。
- 暂停、域名排除和隐身限制对历史标签同样有效；开关与正文授权独立。JSON v2 备份包含元数据但不迁移设置或权限。

历史标签首次开启时，已有标签只记录收下时间，不推测此前的打开时间；后续记录观察到的打开时间。
