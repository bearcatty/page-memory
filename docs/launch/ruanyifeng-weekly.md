# 阮一峰《科技爱好者周刊》投稿草稿

> 投稿地址：https://github.com/ruanyf/weekly/issues （「谁在招人」之外的正常工具推荐 Issue）

## 标题
`推荐一个纯本地、无需账号的 Chrome 浏览记忆扩展：拾页（Shiye）`

## 正文

项目名称：**拾页（Shiye · Page Memory）**
官网与演示：https://shiye.app/
GitHub 仓库：https://github.com/bearcatty/page-memory
Chrome 商店：https://chromewebstore.google.com/detail/bmabganpnohciobojdkcgalmhnejcime

### 一句话介绍
一款 100% 本地运行、无需账号的 Chrome 浏览器扩展，帮你放心关掉未读标签页，并支持按日期、网站或**正文关键词**找回读过的网页。

### 解决什么痛点
Chrome 自带的历史记录只能搜索标题和网址，搜不到网页正文；而市面上大多数稍后阅读或标签管理工具要么要求注册账号上传云端，要么点一下就把所有标签页强行收成一个列表。

拾页把两件事拆开做：
1. **历史标签记忆（主动开启）**：不强行关闭你的标签，只在本机记录链接、标题和打开时间，关掉后按日期/网站/待处理状态找回。
2. **本机正文存档与全文检索（按需授权）**：基于 Mozilla Readability 提取正文，存入本地 IndexedDB，通过 Web Worker 实现本地正文关键词检索与片段高亮。安装默认不申请全站权限，无默认遥测，支持完整 JSON 导出/导入。

（附 12 秒操作演示动图：`docs/assets/shiye-demo.gif`）
