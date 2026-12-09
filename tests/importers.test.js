import test from "node:test";
import assert from "node:assert/strict";
import {parseOneTabText, parseBookmarksHtml, detectExternalImportFormat} from "../extension/importers.js";
import {welcomeGuidePage} from "../extension/demo.js";

test("parseOneTabText parses standard lines, pipe-in-title, bare URLs, deduplicates, and drops unsafe URLs", () => {
  const input = [
    "https://example.com/a?utm_source=x | Article A | Site Name",
    "https://example.com/a | Duplicate Article A",
    "https://example.com/bare",
    "javascript:alert(1) | XSS",
    "chrome://extensions | Internal",
    "not a url at all",
    "  ",
    "http://sub.example.org/post?id=42   Space Separated Title",
  ].join("\n");
  const pages = parseOneTabText(input, 1765000000000);
  assert.equal(pages.length, 3);
  assert.equal(pages[0].url, "https://example.com/a");
  assert.equal(pages[0].title, "Article A | Site Name");
  assert.equal(pages[0].tabMemory.pending, true);
  assert.equal(pages[1].url, "https://example.com/bare");
  assert.equal(pages[1].title, "https://example.com/bare");
  assert.equal(pages[2].url, "http://sub.example.org/post?id=42");
  assert.equal(pages[2].title, "Space Separated Title");
});

test("parseBookmarksHtml parses Netscape Chrome bookmarks, decodes entities, preserves valid ADD_DATE, and skips unsafe links", () => {
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
  <DL><p>
    <DT><H3>Reading</H3>
    <DL><p>
      <DT><A HREF="https://news.ycombinator.com/item?id=123&amp;utm_medium=email" ADD_DATE="1700000000">Show HN: Shiye &amp; Friends &#39;26</A>
      <DT><A HREF="javascript:void(0)" ADD_DATE="1700000001">Bookmarklet</A>
      <DT><A HREF="file:///etc/passwd">Local File</A>
      <DT><A HREF="https://example.com/future" ADD_DATE="99999999999">Future Date Fallback</A>
      <DT><A HREF="https://news.ycombinator.com/item?id=123">Duplicate HN</A>
    </DL><p>
  </DL><p>`;
  const now = 1765000000000;
  const pages = parseBookmarksHtml(html, now);
  assert.equal(pages.length, 2);
  assert.equal(pages[0].url, "https://news.ycombinator.com/item?id=123");
  assert.equal(pages[0].title, "Show HN: Shiye & Friends '26");
  assert.equal(pages[0].firstVisited, 1700000000 * 1000);
  assert.equal(pages[1].url, "https://example.com/future");
  assert.equal(pages[1].firstVisited, now);
});

test("detectExternalImportFormat distinguishes Shiye JSON, Bookmarks HTML, and OneTab text", () => {
  assert.equal(detectExternalImportFormat('{"version":2,"pages":[]}', "backup.json"), "shiye-json");
  assert.equal(detectExternalImportFormat("<!DOCTYPE NETSCAPE-Bookmark-file-1><A HREF=\"https://a.com\">A</A>", "bookmarks.html"), "bookmarks-html");
  assert.equal(detectExternalImportFormat("https://a.com | Title A\n", "onetab.txt"), "onetab-text");
  assert.equal(detectExternalImportFormat("random plain words", "notes.bin"), "unknown");
});

test("welcomeGuidePage generates localized Chinese and English starter pages with searchable keywords", () => {
  const zh = welcomeGuidePage("zh-CN", 1765000000000);
  const en = welcomeGuidePage("en", 1765000000000);
  assert.match(zh.title, /欢迎使用拾页/);
  assert.match(zh.text, /IndexedDB/);
  assert.equal(zh.url, "https://shiye.app/help/");
  assert.match(en.title, /Welcome to Shiye/);
  assert.match(en.text, /IndexedDB/);
  assert.equal(en.url, "https://shiye.app/en/help/");
});
