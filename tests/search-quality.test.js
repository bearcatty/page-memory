import test from "node:test";
import assert from "node:assert/strict";
import {filterRecords, searchScore} from "../extension/core.js";

// A small hand-authored retrieval corpus. Expected results are specified by the
// remembered detail, independently of the search implementation. These fixtures
// are not a benchmark of real-user retention or full semantic understanding.
const source = [
  {
    key: "extension",
    title: "Chrome extensions: lifecycle and local storage",
    text: "Chrome extensions use an event driven service worker. The worker can stop between events, so durable state belongs in IndexedDB rather than global variables. Use content scripts to extract authorized page text. An idle page and a sleeping background worker are different conditions.",
    tags: ["离线工具"],
  },
  {
    key: "agents",
    title: "Building reliable agents",
    text: "Reliable agents start with bounded workflows and evaluation. A retrieval tool should return source evidence instead of an unsupported answer. Tool schemas, task feedback and retry budgets determine whether an autonomous agent can recover from a failed operation.",
    tags: ["评估方法"],
  },
  {
    key: "design",
    title: "界面的留白与可读性",
    text: "阅读界面需要清晰的层级，留白能够让正文获得呼吸空间。字体对比度和行高影响长文可读性，按钮不能只靠颜色表示状态。卡片只是入口，真正的阅读体验发生在正文页面。",
    tags: ["视觉参考"],
  },
  {
    key: "memory",
    title: "个人知识库如何找回旧文章",
    text: "记录访问时间有助于回答什么时候看过。只存摘要会遗漏以后需要的细节，因此正文存档和原始来源同样重要。全文检索结合时间过滤，可以把上周的阅读结果缩小到几篇文章。",
    tags: ["个人记忆"],
  },
  {
    key: "startup",
    title: "验证订阅产品的付费意愿",
    text: "累计注册人数不等于月活跃用户。创业产品应观察持续使用和留存，再通过实际付费验证价值。年付折扣和退款会影响每位用户贡献的收入，不能直接用标价反推付费人数。",
    tags: ["商业研究"],
  },
  {
    key: "cooking",
    title: "周末做一碗番茄鸡蛋面",
    text: "把番茄切块后炒软，加入开水做成汤底。鸡蛋煎熟后放在面条上，最后撒一把葱花。喜欢清淡口味的人可以少放盐，晚餐也能做得简单舒服。",
    tags: ["周末食谱"],
  },
  {
    key: "privacy",
    title: "权限撤销与私人数据的边界",
    text: "邮箱和银行页面应该允许明确排除。关闭自动记录之后，已注入脚本也必须停止保存。删除网页记录不能被仍然打开的标签页立即重新写入。隐身模式中的活动不进入普通知识库。",
    tags: ["隐私控制"],
  },
  {
    key: "travel",
    title: "Kyoto travel notes",
    text: "Visit the temple early in the morning to avoid crowds. The railway station is a useful meeting point. Keep a paper map for the walking route and reserve the evening for a quiet riverside dinner.",
    tags: ["旅行计划"],
  },
];
const records = source.map((item, index) => ({
  ...item,
  id: `https://example.test/${item.key}`,
  url: `https://example.test/${item.key}`,
  summary: "",
  topics: [],
  firstVisited: new Date(2026, 10, index + 1, 10).getTime(),
  lastVisited: new Date(2026, 10, index + 1, 10).getTime(),
  visits: [new Date(2026, 10, index + 1, 10).getTime()],
  archived: false,
  starred: false,
}));

const queries = [
  ["Chrome extensions", "extension"],
  ["indexeddb", "extension"],
  ["event driven service worker", "extension"],
  ["durable state", "extension"],
  ["extensons", "extension"],
  ["离线工具", "extension"],
  ["reliable agents", "agents"],
  ["reliabe agents", "agents"],
  ["tool schemas", "agents"],
  ["retry budgets", "agents"],
  ["评估方法", "agents"],
  ["界面的留白", "design"],
  ["字体对比度", "design"],
  ["长文可读性", "design"],
  ["视觉参考", "design"],
  ["记录访问时间", "memory"],
  ["正文存档", "memory"],
  ["全文检索", "memory"],
  ["个人记忆", "memory"],
  ["付费意愿", "startup"],
  ["年付折扣", "startup"],
  ["月活跃用户", "startup"],
  ["番茄鸡蛋面", "cooking"],
  ["葱花", "cooking"],
  ["权限撤销", "privacy"],
  ["已注入脚本", "privacy"],
  ["隐私控制", "privacy"],
  ["Kyoto", "travel"],
  ["riverside dinner", "travel"],
  ["temple early", "travel"],
];

for (const [query, expected] of queries) {
  test(`retrieval: "${query}" ranks ${expected} first`, () => {
    const matches = filterRecords(records, {query});
    assert.ok(matches.length, `No results for ${query}`);
    assert.equal(matches[0].key, expected);
  });
}

test("Unrelated queries produce no matches rather than recent filler", () => {
  for (const query of ["quantum banana", "黑洞引力透镜", "cryptocurrency derivatives", "恐龙化石"]) {
    assert.deepEqual(filterRecords(records, {query}), [], query);
  }
});

test("A two-word query does not match an unrelated document on only its generic term", () => {
  for (const query of ["cryptocurrency agents", "quantum notes", "riverside derivatives"]) {
    assert.deepEqual(filterRecords(records, {query}), [], query);
  }
});

test("A body-only result remains discoverable even without a summary or title term", () => {
  assert.ok(searchScore(records.find((record) => record.key === "startup"), "年付折扣") > 0);
  assert.equal(searchScore(records.find((record) => record.key === "cooking"), "年付折扣"), 0);
});

test("Search recognizes compatibility Unicode, case and punctuation", () => {
  assert.equal(filterRecords(records, {query: "ＣＨＲＯＭＥ　ＥＸＴＥＮＳＩＯＮＳ"})[0]?.key, "extension");
  assert.equal(filterRecords(records, {query: "TOOL, SCHEMAS!"})[0]?.key, "agents");
});

test("Time filters use any recorded visit, not only the most recent visit", () => {
  const memory = records.find((record) => record.key === "memory");
  const revisited = {
    ...memory,
    lastVisited: new Date(2026, 10, 11, 11).getTime(),
    visits: [...memory.visits, new Date(2026, 10, 11, 11).getTime()],
  };
  assert.deepEqual(filterRecords([revisited], {query: "正文存档", from: "2026-11-04", to: "2026-11-04"}).map((r) => r.key), ["memory"]);
  assert.equal(filterRecords([revisited], {query: "正文存档", from: "2026-11-05", to: "2026-11-10"}).length, 0);
  assert.equal(filterRecords([revisited], {query: "正文存档", from: "2026-11-11", to: "2026-11-11"}).length, 1);
});

test("Cached search must see replacement records after tags or body change", () => {
  const original = records.find((record) => record.key === "travel");
  assert.equal(searchScore(original, "黄山索道"), 0);
  const edited = {...original, tags: ["黄山索道"], text: original.text + "\nNew hiking plans."};
  assert.ok(searchScore(edited, "黄山索道") > 0);
  assert.ok(searchScore(edited, "hiking plans") > 0);
});

test("Archived content is found only in archive; starred state filters separately", () => {
  const selected = {...records[0], archived: true, starred: true};
  assert.equal(filterRecords([selected], {query: "IndexedDB"}).length, 0);
  assert.equal(filterRecords([selected], {query: "IndexedDB", view: "starred"}).length, 0);
  assert.equal(filterRecords([selected], {query: "IndexedDB", view: "archive"}).length, 1);
});
