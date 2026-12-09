import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import {DEFAULT_SETTINGS, localDateKey, visitedOn, canonicalUrl, isExcluded, filterRecords} from "../extension/core.js";
import {EN} from "../extension/i18n-en.js";
import {UI_CATALOGS} from "../extension/i18n.js";

const source = (await readFile(new URL("../extension/popup.js", import.meta.url), "utf8")).replace(/^import .*;\n/gm, "");
const languageSource = (await readFile(new URL("../extension/i18n.js", import.meta.url), "utf8"))
  .replace(/^import .*;\n/gm, "").replace(/^export /gm, "");
const settle = async (predicate) => {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("Popup did not settle");
};
async function popup({paused, granted = false, answer = true}) {
  const nodes = new Map();
  const node = (id) => {
    if (!nodes.has(id)) nodes.set(id, {textContent: "", style: {}, disabled: false});
    return nodes.get(id);
  };
  let stored = {...DEFAULT_SETTINGS, paused};
  let release;
  const requested = new Promise((resolve) => { release = resolve; });
  const writes = [], messages = [];
  const chrome = {
    permissions: {
      contains: async () => granted,
      request: () => requested.then(() => { if (answer) granted = true; return answer; }),
    },
    storage: {local: {
      get: async () => ({settings: structuredClone(stored)}),
      set: async ({settings}) => { writes.push(structuredClone(settings)); stored = structuredClone(settings); },
    }},
    tabs: {query: async () => [{url: "https://example.com/article"}]},
    runtime: {id: "popup-test", onMessage: {addListener() {}}, sendMessage: async (message) => {
      messages.push(message.type);
      return {ok: true, saved: true, captureStatus: "article"};
    }},
  };
  const document = {
    documentElement: {lang: "zh-CN"}, body: {}, title: "",
    getElementById: node, querySelector: () => null,
    querySelectorAll: (selector) => selector === "button" ? [...nodes.values()] : [],
    createTreeWalker: () => ({nextNode: () => null}), addEventListener() {},
  };
  // Keep the real language initialization and popup handlers in an async scope:
  // the browser loads popup.js as a module, while VM Script has no top-level await.
  await vm.runInNewContext(`(async () => {\n${languageSource}\n${source}\n})()`, {
    chrome, document, navigator: {language: "zh-CN"}, NodeFilter: {SHOW_TEXT: 4}, EN, DE:UI_CATALOGS.de, ES:UI_CATALOGS.es, FR:UI_CATALOGS.fr, JA:UI_CATALOGS.ja, PT_BR:UI_CATALOGS["pt-BR"], ZH_TW:UI_CATALOGS["zh-TW"],
    DEFAULT_SETTINGS, localDateKey, visitedOn, canonicalUrl, isExcluded, filterRecords, allPages: async () => [],
  });
  await settle(() => node("pause").textContent && !node("pause").disabled);
  return {node, writes, messages, release, settings: () => stored,
    externalPause: () => { stored = {...stored, paused: true, excludedDomains: ["private.example"]}; }};
}

for (const paused of [false, true]) {
  test(`Popup authorization preserves paused=${paused}; only explicit continue may resume`, async () => {
    const ui = await popup({paused});
    ui.node("grant").onclick(); ui.release();
    await settle(() => !ui.node("grant").disabled);
    assert.equal(ui.settings().paused, paused);
    assert.equal(ui.writes.length, 0, "Authorizing must not overwrite settings");
    assert.match(ui.node("status-label").textContent, paused ? /自动记录.*已暂停/ : /全站自动记录已开启/);
    assert.match(ui.node("current-status").textContent, paused ? /仍暂停/ : /自动记录已开启/);
    if (paused) {
      assert.ok(!ui.messages.includes("CAPTURE_ACTIVE_TAB"));
      ui.node("pause").onclick();
      await settle(() => !ui.node("pause").disabled);
      assert.equal(ui.settings().paused, false);
      assert.equal(ui.writes.length, 1);
    }
  });
  test(`Denied authorization preserves paused=${paused} and does not announce automatic recording`, async () => {
    const ui = await popup({paused, answer: false});
    ui.node("grant").onclick(); ui.release();
    await settle(() => !ui.node("grant").disabled);
    assert.equal(ui.settings().paused, paused);
    assert.equal(ui.writes.length, 0);
    assert.ok(!ui.messages.includes("REQUEST_HOST_ACCESS"));
    assert.match(ui.node("current-status").textContent, paused ? /仍暂停/ : /未开启自动记录/);
  });
}
test("Authorization does not overwrite a pause/exclusion change made while the request is pending", async () => {
  const ui = await popup({paused: false});
  ui.node("grant").onclick(); ui.externalPause(); ui.release();
  await settle(() => !ui.node("grant").disabled);
  assert.equal(ui.settings().paused, true);
  assert.deepEqual(ui.settings().excludedDomains, ["private.example"]);
  assert.equal(ui.writes.length, 0);
  assert.match(ui.node("current-status").textContent, /仍暂停/);
});
for (const paused of [false, true]) {
  test(`Popup displays granted automatic mode with paused=${paused} without changing settings`, async () => {
    const ui = await popup({paused, granted: true});
    assert.equal(ui.node("grant").hidden, true);
    assert.equal(ui.node("revoke").hidden, false);
    assert.match(ui.node("status-label").textContent, paused ? /自动记录.*已暂停/ : /全站自动记录已开启/);
    assert.equal(ui.writes.length, 0);
    assert.ok(!ui.messages.includes("CAPTURE_ACTIVE_TAB"));
  });
}
