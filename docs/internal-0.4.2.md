# 0.4.2内部安装/发版指引
源为固定0.4.1 commit 1c838e4；不混Google登录/同步/ASO待审文案或评价提示。扩展A图标16/32/48/128；默认权限、API空、采集/数据库不变。
Chrome→扩展程序→开发者模式→加载已解压extension/，仅隔离测试配置；商店用户仍用公开0.4.1，不把内部ZIP给普通用户替代升级。本机候选卸载时会打开尚未发布的固定卸载反馈URL；实际卸载验证须在fixture中拦截为本机，禁止用真实生产地址试写。网站页面先经OP发布/隐私披露验收再发布扩展；这两个新生产步骤均本人单独同意。
Install internally: in an isolated Chrome profile, open Extensions, enable Developer mode, and load the extension/ directory. Public users should continue installing 0.4.1 from the Chrome Web Store. Tab memory records current/future ordinary tabs only after enabling it; it cannot restore tabs closed before installation. Optional page-text capture is separate. No account or cloud sync is provided. The exit survey is optional and sends nothing until you choose to send an email.
