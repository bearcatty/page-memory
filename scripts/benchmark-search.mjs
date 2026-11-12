import {performance} from "node:perf_hooks";
import {randomInt} from "node:crypto";
import {filterRecords} from "../extension/core.js";

const count = 2000;
const characters = 10400;
const iterations = 30;
const topics = [
  ["浏览记忆", "个人浏览记录需要保留原始来源、正文和访问时间。", "历史记录"],
  ["Browser storage", "IndexedDB stores durable article snapshots outside service worker globals.", "storage"],
  ["可靠智能体", "工具调用需要清晰的输入输出，以及失败重试与评估反馈。", "人工智能"],
  ["界面设计", "字体对比度、留白和行高影响长文阅读体验。", "设计"],
  ["产品留存", "累计注册不是活跃用户，真实付费意愿需要持续使用验证。", "商业"],
  ["Cooking notes", "Tomato noodles with eggs and spring onions make a simple dinner.", "生活"],
];
const queryPool = [
  "原始来源", "访问时间", "durable article", "IndexedDB", "失败重试",
  "工具调用", "字体对比度", "长文阅读", "付费意愿", "累计注册",
  "tomato noodles", "spring onions", "quantum banana", "黑洞引力透镜",
  "browser storag", "个人浏览记录", "article snapshots", "留白",
];

function corpus() {
  return Array.from({length: count}, (_, index) => {
    const [title, sentence, tag] = topics[index % topics.length];
    const text = sentence.repeat(Math.ceil(characters / sentence.length)).slice(0, characters);
    return {
      id: `https://example.test/article/${index}`,
      url: `https://example.test/article/${index}`,
      title: `${title} ${index}`,
      text,
      summary: sentence,
      tags: [tag],
      topics: [],
      firstVisited: 1730000000000 + index * 2000,
      lastVisited: 1730000000000 + index * 2000,
      visits: [1730000000000 + index * 2000],
      archived: false,
      starred: false,
    };
  });
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (n) => Number(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * n) - 1)].toFixed(1));
  return {
    minMs: Number(sorted[0].toFixed(1)),
    medianMs: percentile(.5),
    p95Ms: percentile(.95),
    maxMs: Number(sorted.at(-1).toFixed(1)),
  };
}

function measure(records, query) {
  const start = performance.now();
  const matches = filterRecords(records, {query});
  return {elapsed: performance.now() - start, matches: matches.length};
}

// One cold query measures normalization/index preparation. A fresh corpus
// prevents a previous invocation's WeakMap entries from masquerading as cold.
const firstCorpus = corpus();
const coldQuery = queryPool[randomInt(queryPool.length)];
const cold = measure(firstCorpus, coldQuery);

// Explicit warm-up touches every document before random, mixed queries.
filterRecords(firstCorpus, {query: "warmup-unmatched-query"});
const warmSamples = [];
const queries = [];
for (let i = 0; i < iterations; i++) {
  const query = queryPool[randomInt(queryPool.length)];
  const sample = measure(firstCorpus, query);
  warmSamples.push(sample.elapsed);
  queries.push({query, elapsedMs: Number(sample.elapsed.toFixed(1)), matches: sample.matches});
}
console.log(JSON.stringify({
  measuredAt: new Date().toISOString(),
  node: process.version,
  platform: `${process.platform}/${process.arch}`,
  corpus: {records: count, charactersPerRecord: characters, totalCharacters: count * characters},
  scope: "Pure core filterRecords only; excludes IndexedDB loading, rendering and input scheduling.",
  cold: {query: coldQuery, elapsedMs: Number(cold.elapsed.toFixed(1)), matches: cold.matches},
  warm: {iterations, ...stats(warmSamples)},
  target: {warmP95Ms: 200, met: stats(warmSamples).p95Ms < 200},
  note: "Synthetic corpus and machine-specific measurements. This is a diagnostic report, not a hard CI threshold or a claim about real-user search accuracy.",
  samples: queries,
}, null, 2));
