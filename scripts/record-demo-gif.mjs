// Record a crisp ~12s product demo GIF from the real Shiye extension UI
// using the fictional sample library (no private browsing data).
import puppeteer from "puppeteer-core";
import {readFile, mkdir, mkdtemp, rm, copyFile} from "node:fs/promises";
import {resolve} from "node:path";
import {tmpdir} from "node:os";
import {execFileSync} from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const control = resolve(root, "../shiye-control");
const outDir = resolve(root, "artifacts/promo");
const docsAssets = resolve(root, "docs/assets");
await mkdir(outDir, {recursive: true});
await mkdir(docsAssets, {recursive: true});

const scratch = await mkdtemp(resolve(tmpdir(), "shiye-gif-"));
const framesDir = resolve(scratch, "frames");
await mkdir(framesDir, {recursive: true});
const samplePath = resolve(control, "store-screenshots-v2/fictional-library.json");

let frameIndex = 0;
async function snap(page, repeats = 1) {
  const buf = await page.screenshot({type: "png"});
  const {writeFile} = await import("node:fs/promises");
  for (let i = 0; i < repeats; i++) {
    const name = `frame-${String(frameIndex++).padStart(4, "0")}.png`;
    await writeFile(resolve(framesDir, name), buf);
  }
}

let browser;
try {
  browser = await puppeteer.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    userDataDir: resolve(scratch, "profile"),
    args: ["--no-first-run", "--no-default-browser-check"],
    defaultViewport: {width: 1120, height: 700, deviceScaleFactor: 1},
  });
  const id = await browser.installExtension(resolve(root, "extension"));
  const base = `chrome-extension://${id}`;
  const app = await browser.newPage();
  await app.goto(`${base}/app.html`, {waitUntil: "domcontentloaded"});
  await app.waitForSelector("#settings-btn", {timeout: 15000});

  const sampleJson = JSON.parse(await readFile(samplePath, "utf8"));
  await app.evaluate(async (pages) => {
    const {importPages} = await import("./db.js");
    const {mergeCapture} = await import("./core.js");
    const {normalizeTabMemory} = await import("./tab-memory.js");
    const normalized = pages.map((p) => {
      const merged = mergeCapture(undefined, {
        url: p.url, title: p.title, text: p.text, siteName: p.siteName, navigationId: p.url,
      }, p.lastVisited);
      return {
        ...merged,
        firstVisited: p.firstVisited, lastVisited: p.lastVisited, visits: p.visits,
        starred: Boolean(p.starred), archived: Boolean(p.archived),
        tags: Array.isArray(p.tags) ? p.tags : [],
        tabMemory: normalizeTabMemory(p.tabMemory),
      };
    });
    await importPages(normalized);
    const {settings = {}} = await chrome.storage.local.get("settings");
    await chrome.storage.local.set({
      "shiye-ui-language": "en",
      settings: {...settings, tabMemoryEnabled: true, paused: false},
    });
  }, sampleJson.pages);

  await app.reload({waitUntil: "domcontentloaded"});
  await app.waitForFunction(() => document.documentElement.lang === "en", {timeout: 15000});
  await app.waitForSelector(".card", {timeout: 15000});
  await app.addStyleTag({content: ".language-setting{display:none!important}"});
  await app.evaluate(() => {
    document.getElementById("dismiss-welcome")?.click();
    window.scrollTo(0, 0);
  });
  await new Promise((r) => setTimeout(r, 250));

  // Scene 1: Overview cards (1.8s @ 10fps = 18 frames)
  await snap(app, 18);

  // Scene 2: Switch to list view & open date filter
  await app.evaluate(() => {
    document.getElementById("list-btn").click();
    document.getElementById("filter-btn").click();
  });
  await new Promise((r) => setTimeout(r, 200));
  await snap(app, 8);

  // Scene 3: Type "feedback loop" into search bar letter by letter
  const query = "feedback loop";
  for (let i = 1; i <= query.length; i++) {
    const partial = query.slice(0, i);
    await app.evaluate((q) => {
      const input = document.getElementById("search");
      input.focus();
      input.value = q;
      input.dispatchEvent(new Event("input", {bubbles: true}));
      if (q === "feedback loop") input.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}));
    }, partial);
    await new Promise((r) => setTimeout(r, i === query.length ? 300 : 60));
    await snap(app, i === query.length ? 22 : 2);
  }

  // Scene 4: Open reader modal to show saved full text & source link
  await app.evaluate(() => {
    document.querySelector('[data-action="open"]')?.click();
  });
  await app.waitForSelector("#reader[open]", {timeout: 10000});
  await new Promise((r) => setTimeout(r, 250));
  await snap(app, 22);

  // Scene 5: Close reader, open Settings & Data to show 100% local + JSON export
  await app.evaluate(() => {
    document.getElementById("reader-close")?.click();
    document.getElementById("settings-btn")?.click();
  });
  await app.waitForSelector("#settings[open]", {timeout: 10000});
  await app.evaluate(() => {
    document.querySelector("#settings .data-actions")?.scrollIntoView({block: "center"});
  });
  await new Promise((r) => setTimeout(r, 250));
  await snap(app, 22);

  const gifOut = resolve(outDir, "shiye-demo.gif");
  const swiftSrc = resolve(scratch, "make_gif.swift");
  const {writeFile} = await import("node:fs/promises");
  await writeFile(swiftSrc, `
import Foundation
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
let framesDir = URL(fileURLWithPath: args[1])
let outUrl = URL(fileURLWithPath: args[2])
let files = try FileManager.default.contentsOfDirectory(at: framesDir, includingPropertiesForKeys: nil)
  .filter { $0.pathExtension == "png" }
  .sorted { $0.lastPathComponent < $1.lastPathComponent }

guard let dest = CGImageDestinationCreateWithURL(outUrl as CFURL, UTType.gif.identifier as CFString, files.count, nil) else {
  fatalError("Failed to create GIF destination")
}
let gifProps = [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary
CGImageDestinationSetProperties(dest, gifProps)
let frameProps = [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 0.1, kCGImagePropertyGIFUnclampedDelayTime: 0.1]] as CFDictionary

for url in files {
  if let src = CGImageSourceCreateWithURL(url as CFURL, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) {
    CGImageDestinationAddImage(dest, img, frameProps)
  }
}
guard CGImageDestinationFinalize(dest) else { fatalError("Failed to finalize GIF") }
print("Wrote GIF with \\(files.count) frames to \\(outUrl.path)")
`);

  execFileSync("/usr/bin/swift", [swiftSrc, framesDir, gifOut], {stdio: "inherit"});
  await copyFile(gifOut, resolve(docsAssets, "shiye-demo.gif"));
  console.log("Recorded demo GIF:", {frames: frameIndex, gifOut});
} finally {
  if (browser) await browser.close();
  await rm(scratch, {recursive: true, force: true});
}
