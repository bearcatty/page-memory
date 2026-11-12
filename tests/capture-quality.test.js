import test from "node:test";
import assert from "node:assert/strict";
import {canonicalUrl, cleanText, mergeCapture, summarize} from "../extension/core.js";

const body = "个人浏览记忆应当保存网页正文和原始来源，帮助用户找回当时看到的细节。\n同一篇文章的重复访问应保留时间，而不是不断创建重复的收藏卡片。\n发生动态页面切换时，需要等待正文完成加载，不能把临时占位文字当作新的文章内容。\n暂停记录和排除域名应当立即生效，避免采集用户没有授权的私人页面。";
const original = {
  url: "https://example.test/notes?id=1&utm_source=newsletter#intro",
  title: "个人浏览记忆产品设计",
  text: body.repeat(2),
  author: "原作者",
  siteName: "设计笔记",
  navigationId: "tab-a-doc-1",
};

test("Normal fragment anchors merge, route fragments remain distinct", () => {
  assert.equal(canonicalUrl(original.url), "https://example.test/notes?id=1");
  assert.equal(canonicalUrl("https://example.test/app#/articles/1"), "https://example.test/app#/articles/1");
  assert.equal(canonicalUrl("https://example.test/app#!/articles/2"), "https://example.test/app#!/articles/2");
  assert.notEqual(canonicalUrl("https://example.test/app#/articles/1"), canonicalUrl("https://example.test/app#/articles/2"));
  assert.equal(canonicalUrl("https://example.test/app?page=3&utm_medium=email#/articles/2"), "https://example.test/app?page=3#/articles/2");
});

test("Alternating updates from two live tabs do not inflate visit count", () => {
  let record = mergeCapture(undefined, original, 100000);
  record = mergeCapture(record, {...original, navigationId: "tab-b-doc-1"}, 102000);
  record = mergeCapture(record, {...original, text: original.text + "\n稍后补充的正文。"}, 104000);
  record = mergeCapture(record, {...original, navigationId: "tab-b-doc-1", text: original.text + "\n另一标签页补充的正文。"}, 106000);
  assert.deepEqual(record.visits, [100000, 102000]);
  assert.equal(record.firstVisited, 100000);
  assert.equal(record.lastVisited, 102000);
});

test("A genuine subsequent document navigation adds another visit", () => {
  const first = mergeCapture(undefined, original, 100000);
  const next = mergeCapture(first, {...original, navigationId: "tab-a-doc-2"}, 200000);
  assert.deepEqual(next.visits, [100000, 200000]);
});

test("Navigation identity history is bounded but preserves recent identities", () => {
  let record;
  for (let i = 0; i < 300; i++) {
    record = mergeCapture(record, {...original, navigationId: `doc-${i}`}, 100000 + i * 2000);
  }
  assert.ok(Array.isArray(record.navigationIds));
  assert.ok(record.navigationIds.length <= 256);
  assert.ok(record.navigationIds.includes("doc-299"));
  const before = record.visits.length;
  const updated = mergeCapture(record, {...original, navigationId: "doc-298"}, 800000);
  assert.equal(updated.visits.length, before);
});

test("Existing v1 records with only lastNavigation do not duplicate the current visit", () => {
  const saved = mergeCapture(undefined, original, 100000);
  const legacy = {...saved};
  delete legacy.navigationIds;
  assert.equal(mergeCapture(legacy, original, 110000).visits.length, 1);
});

test("Short loading placeholder preserves article title, author, body and topics", () => {
  const first = mergeCapture(undefined, original, 100000);
  const hydrated = mergeCapture(first, {
    ...original,
    title: "Loading…",
    text: "请稍候，正在加载",
    author: "",
    siteName: "",
  }, 110000);
  assert.equal(hydrated.title, first.title);
  assert.equal(hydrated.author, first.author);
  assert.equal(hydrated.siteName, first.siteName);
  assert.equal(hydrated.text, first.text);
  assert.deepEqual(hydrated.topics, first.topics);
  assert.equal(hydrated.captureStatus, "article");
});

test("Capture changes retain the user's tags, archive and long-term retention choices", () => {
  const first = {...mergeCapture(undefined, original, 100000), starred: true, archived: true, tags: ["研究资料", "待实践"]};
  const updated = mergeCapture(first, {...original, text: original.text + "\n新段落"}, 110000);
  assert.equal(updated.starred, true);
  assert.equal(updated.archived, true);
  assert.deepEqual(updated.tags, ["研究资料", "待实践"]);
});

test("Marketing meta descriptions do not displace useful article sentences", () => {
  const advertisement = "每天都在改变世界，马上免费注册，成为你自己的知识大师。现在开始，无限可能等着你，一起探索全新的未来！";
  const summary = summarize(body, advertisement);
  assert.ok(summary.includes("网页正文") || summary.includes("重复访问") || summary.includes("动态页面"));
  assert.equal(summary.includes("马上免费注册"), false);
  assert.equal(summary.includes("知识大师"), false);
});

test("Summary content is grounded in stored article text", () => {
  const summary = summarize(body, "不在正文中的营销话术，声称所有用户能够永远记住一切并获得十倍工作效率，现在立即加入我们一起改变世界！");
  const sentences = summary.split(/(?<=[。！？.!?])\s*/u).filter(Boolean);
  assert.ok(sentences.length > 0);
  for (const sentence of sentences) {
    assert.ok(cleanText(body).includes(sentence.trim()), `Unsupported summary sentence: ${sentence}`);
  }
});

test("URL tracking normalization avoids duplicate cards without losing meaningful query fields", () => {
  const a = mergeCapture(undefined, original, 100000);
  const b = mergeCapture(a, {...original, url: "https://example.test/notes?utm_source=other&id=1#details", navigationId: "other"}, 102000);
  assert.equal(a.id, b.id);
  assert.notEqual(a.id, canonicalUrl("https://example.test/notes?id=2"));
  assert.throws(() => canonicalUrl("javascript:alert(1)"));
});
