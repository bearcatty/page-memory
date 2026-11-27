import test from "node:test";
import assert from "node:assert/strict";
import {canonicalUrl, isExcluded, normalizeDomains, mergeCapture, filterRecords, searchScore, localDateKey, yesterdayKey, recordRecall, shouldShowReviewPrompt} from "../extension/core.js";
const text = "这是一篇关于浏览器插件的文章，介绍如何自动保存浏览过的网页。文章正文应当保存在本地数据库中，支持全文检索和访问时间查询。\n人工智能可以帮助用户回顾过去阅读的内容，同时保留每次阅读的上下文。".repeat(5);
const capture = {url: "https://example.com/article", title: "Chrome extension automatic memory", text, navigationId: "tab-1"};
test("Canonical URL removes marketing parameters, retains meaningful parameters and rejects unsafe URLs", () => {
  assert.equal(canonicalUrl("https://example.com/a?utm_source=x&id=3#heading"), "https://example.com/a?id=3");
  assert.equal(canonicalUrl("https://example.com/a?page=2&id=3"), "https://example.com/a?id=3&page=2");
  assert.throws(() => canonicalUrl("javascript:alert(1)"));
});
test("Domain exclusions match exact hosts and subdomains only", () => {
  assert.equal(isExcluded("https://docs.private.example.com/a", ["example.com"]), true);
  assert.equal(isExcluded("https://badexample.com", ["example.com"]), false);
  assert.deepEqual(normalizeDomains("https://Mail.Google.com/inbox\n*.example.com"), ["mail.google.com", "example.com"]);
});
test("Content updates do not count as visits; new navigations preserve user organization", () => {
  const first = mergeCapture(undefined, capture, 100000);
  const second = mergeCapture({...first, starred: true, tags: ["研究"]}, {...capture, text: text + "新的段落"}, 120000);
  assert.equal(second.visits.length, 1);
  assert.equal(second.starred, true);
  assert.deepEqual(second.tags, ["研究"]);
  const third = mergeCapture(second, {...capture, navigationId: "tab-2"}, 150000);
  assert.deepEqual(third.visits, [100000, 150000]);
  assert.equal(third.firstVisited, 100000);
});
test("Transient short page does not replace a previously captured article", () => {
  const first = mergeCapture(undefined, capture);
  assert.equal(mergeCapture(first, {...capture, text: "Loading…"}).text, text);
});
test("Search finds body, partial Chinese phrases and a single Latin typo", () => {
  const record = mergeCapture(undefined, capture);
  assert.ok(searchScore(record, "访问时间") > 0);
  assert.ok(searchScore(record, "extenson") > 0);
  assert.ok(searchScore(record, "浏览器自动保存") > 0);
  assert.equal(searchScore(record, "quantum banana"), 0);
});
test("Date filter matches any visit, including the old visit of a revisited article", () => {
  const first = new Date(2026, 10, 1, 10).getTime();
  const last = new Date(2026, 10, 11, 10).getTime();
  const record = {...mergeCapture(undefined, capture, first), lastVisited: last, visits: [first, last]};
  assert.equal(filterRecords([record], {from: "2026-11-01", to: "2026-11-01"}).length, 1);
  assert.equal(filterRecords([record], {from: "2026-11-02", to: "2026-11-02"}).length, 0);
});
test("Archive and starred filters are independent, and yesterday handles month boundaries", () => {
  const record = {...mergeCapture(undefined, capture), starred: true, archived: true};
  assert.equal(filterRecords([record], {view: "all"}).length, 0);
  assert.equal(filterRecords([record], {view: "archive"}).length, 1);
  assert.equal(filterRecords([record], {view: "starred"}).length, 0);
  const march = new Date(2026, 2, 1, 10).getTime();
  assert.equal(yesterdayKey(march), "2026-02-28");
  assert.equal(localDateKey(march), "2026-03-01");
});
test("Review prompt shows only after 2 recalls and stays hidden once dismissed", () => {
  let state = {recalls: 0, dismissed: false};
  assert.equal(shouldShowReviewPrompt(state), false);
  state = recordRecall(state);
  assert.equal(shouldShowReviewPrompt(state), false);
  state = recordRecall(state);
  assert.equal(shouldShowReviewPrompt(state), true);
  const dismissed = {...state, dismissed: true};
  assert.equal(shouldShowReviewPrompt(dismissed), false);
  assert.equal(shouldShowReviewPrompt(recordRecall(dismissed)), false);
});
