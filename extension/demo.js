import {currentLanguage} from "./i18n.js";
import {mergeCapture} from "./core.js";

export function demoPages() {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  yesterday.setHours(14, 30, 0, 0);
  const items = [
    ["构建你的第二大脑：让知识真正为你所用", "https://example.com/second-brain", "产品设计", "知识管理的目的不是囤积更多信息，而是在需要的时候找到它。一个有效的知识系统应该降低记录的负担，让想法自然地连接起来。\n我们每天阅读大量内容，往往忘记收藏那些后来才发现有用的网页。通过自动保存阅读内容，保留来源和时间，可以帮助我们在新的任务中重新使用这些知识。\n尝试围绕项目组织资料，保留原始上下文，并定期回顾那些让你产生新想法的段落。不要因为追求完美的分类而放弃记录。", "◎"],
    ["Building effective agents: 从工作流到自主智能体", "https://example.com/effective-agents", "人工智能", "构建有效的 AI 智能体，需要从最简单的工作流开始。明确目标、设置反馈机制，再逐步引入自主决策，比一开始就设计复杂架构更容易验证。\n工作流通过预定义路径编排模型与工具，智能体则动态决定步骤。选择合适的方式取决于任务的可预测性和实际收益。\n每个系统都需要清晰的工具接口、可追溯的执行过程，以及针对真实任务的评估。可靠性来自小步验证。", "✳"],
    ["好的界面，应该让人忘记界面的存在", "https://example.com/quiet-interface", "产品设计", "设计的价值体现在用户能够顺利完成任务。减少不必要的选择，用清晰的层级组织信息，让复杂功能有一个简单的入口。\n颜色、间距与字体共同形成界面的节奏。给内容呼吸的空间，让重要操作自然显现。\n当你设计一个阅读产品时，应当让阅读本身成为焦点。保存、分类和回顾可以安静地发生在后台。", "◒"],
    ["Chrome 扩展开发：理解 Manifest V3", "https://example.com/manifest-v3", "开发", "Chrome 扩展的后台服务工作线程采用事件驱动机制。它可能随时停止，因此重要状态需要存储到持久化数据库。\n内容脚本可以读取授权网页的 DOM，后台负责协调保存与通知。通过消息通信将提取后的正文写入 IndexedDB，能够保留较大的文章内容。\n设计自动采集时，还要处理动态页面、重复导航以及权限撤销等情况。", "⌘"],
    ["从想法到产品：先验证一个真实的问题", "https://example.com/start-small", "商业", "创业早期最有价值的进展，是证明有人确实需要你解决的问题。先找到一小群目标用户，观察他们目前怎样完成任务，再用简单产品验证改进。\n注册数不能替代持续使用，功能数量也不能替代真正节省的时间。把指标落在具体任务上，更容易判断产品是否创造了价值。\n用连续两周的实际使用，衡量找回信息的成功率、用户回访和付费意愿。", "↗"],
    ["为专注留一点空间", "https://example.com/slow-reading", "阅读生活", "在信息流中保留专注，意味着主动选择阅读的节奏。每天留出一段没有打断的时间，认真阅读一篇文章，比浏览几十条标题更能留下记忆。\n阅读之后，写下一个问题或一句自己的想法。知识和生活之间的联系，常常从这个小动作开始。\n回顾不是复习所有内容，而是重新遇见那些曾让你停下来思考的片刻。", "☷"],
  ];
  const english = [
    ["Build your second brain: make knowledge useful", "https://example.com/second-brain", "Product design", "The purpose of knowledge management is to find information when you need it, rather than collect more of it. A useful system lowers the effort of saving and helps ideas connect.\nWe read many pages every day and often forget to bookmark the ones that later matter. Keeping content with its source and time makes it easier to reuse in a new task.\nOrganize around projects, retain context and revisit passages that sparked an idea. Do not let perfect categories stop you from saving.", "◎"],
    ["Building effective agents: workflows and autonomy", "https://example.com/effective-agents", "AI", "Start with the simplest workflow when building an AI agent. Define the goal and feedback before adding autonomous decisions. Small steps are easier to evaluate than a complex architecture.\nWorkflows follow predefined paths; agents choose steps dynamically. The right choice depends on predictability and actual benefit.\nClear tool interfaces, traceable actions and evaluation on real tasks are essential. Reliability grows through small, verified improvements.", "✳"],
    ["Good interfaces let you forget the interface", "https://example.com/quiet-interface", "Product design", "Design helps people finish their tasks. Remove unnecessary choices and organize information with a clear hierarchy so complex features have a simple entry point.\nColor, spacing and type create a rhythm. Leave room for content and make important actions easy to discover.\nFor a reading product, reading should stay in focus. Saving, organizing and review can happen quietly in the background.", "◒"],
    ["Chrome extension development: understanding Manifest V3", "https://example.com/manifest-v3", "Development", "Chrome extension service workers are event-driven and may stop at any time. Important state belongs in persistent storage.\nContent scripts can read authorized page DOM while the worker coordinates saving and notifications. Messaging extracted text to IndexedDB supports larger articles.\nAutomatic capture must also handle dynamic pages, repeated navigation and revoked permissions. Permission checks belong at each real write boundary.", "⌘"],
    ["From idea to product: validate a real problem first", "https://example.com/start-small", "Business", "Early progress means proving that someone needs the problem solved. Find a small audience, observe how they work and use a simple product to test the improvement.\nSign-ups do not replace sustained use, and feature counts do not replace time saved. Measure specific tasks to learn whether the product creates value.\nObserve repeated use to measure recall success, return visits and willingness to pay. Keep your claims close to actual evidence.", "↗"],
    ["Leave room for focused reading", "https://example.com/slow-reading", "Reading", "Focus means choosing your reading pace in a fast-moving feed. An uninterrupted article can leave a stronger memory than skimming dozens of headlines.\nAfter reading, write down a question or idea in your own words. Small actions help connect knowledge to everyday life.\nReview is not just revision. It is another encounter with the passages that once made you pause and think.", "☷"],
  ];
  return (currentLanguage() === "en" ? english : items).map(([title, url, topic, text], i) => {
    const page = mergeCapture(undefined, {title, url, text, navigationId: `demo-${i}`}, yesterday.getTime() + i * 600000);
    return {...page, topics: [topic], starred: i === 0, demo: true};
  });
}

export function welcomeGuidePage(language = currentLanguage(), now = Date.now()) {
  const isZh = String(language || "").toLowerCase().startsWith("zh");
  const spec = isZh
    ? {
        title: "欢迎使用拾页：10 秒学会保存网页与本机全文搜索",
        url: "https://shiye.app/help/",
        topic: "使用指南",
        text: [
          "欢迎使用拾页（Shiye）。你保存的所有网页都 100% 留在当前浏览器的本地 IndexedDB 中，无需账号，也不上传云端。",
          "三种保存方式：\n1. 点击保存（默认）：浏览文章时点击浏览器右上角的「拾页」图标，把当前页正文留在本机。\n2. 历史标签（免额外权限）：开启后可放心关闭几十个未读标签，后续按标题、网址或日期找回。\n3. 全站自动保存（可选）：在「设置与数据」中授权后，平时读过的网页会自动入库，以后像搜本地文档一样搜网页正文。",
          "现在就试一次全文搜索：关掉这篇详情，在顶部搜索框输入「IndexedDB」或「离线全文」试试。Chrome 自带历史记录只能搜标题，拾页可以直接搜到正文里的原话。",
          "熟悉后，你可以随时点击下方「删除这条记录」移除这篇引导页。",
        ].join("\n"),
      }
    : {
        title: "Welcome to Shiye: Save Tabs and Full-Text Search Locally",
        url: "https://shiye.app/en/help/",
        topic: "Getting Started",
        text: [
          "Welcome to Shiye (Page Memory). Everything you save stays 100% local in your browser's IndexedDB with no account and no cloud upload.",
          "Three ways to save:\n1. Click to save (default): Click the Shiye icon in Chrome's toolbar on any article to save its full text locally.\n2. Remember unread tabs: Turn on Tab History to close 50+ unread tabs safely and find them later by title, URL, or date.\n3. Hands-free full-text history (optional): Enable Auto-Capture in Settings so pages you read are indexed automatically.",
          "Try full-text search right now: Close this reader and type \"IndexedDB\" or \"Ctrl+H\" in the search bar at the top. Unlike Chrome's Ctrl+H (which only searches titles and URLs), Shiye finds words inside the body text.",
          "Once you're ready, you can delete this starter guide anytime using the Delete button below.",
        ].join("\n"),
      };
  const page = mergeCapture(undefined, {title: spec.title, url: spec.url, text: spec.text, navigationId: "welcome-guide"}, now);
  return {...page, topics: [spec.topic], starred: false};
}
