import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

const root = resolve(import.meta.dirname, '..');
const pageRoot = resolve(root, 'release-overlays/uninstall/feedback/uninstall');
const allowed = new Set(['index.html', 'feedback.js', 'feedback.css', 'icon.png']);
const requests = [];
const server = createServer(async (req, res) => {
  requests.push({method: req.method, url: req.url});
  const name = req.url === '/feedback/uninstall/' ? 'index.html' : req.url.split('/').pop();
  if (!allowed.has(name) || req.method !== 'GET' || req.url.includes('?')) {
    res.writeHead(404).end(); return;
  }
  const types = {'html': 'text/html', 'js': 'text/javascript', 'css': 'text/css', 'png': 'image/png'};
  res.setHeader('Content-Type', types[name.split('.').pop()]);
  res.end(await readFile(resolve(pageRoot, name)));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/feedback/uninstall/`;
const scratch = await mkdtemp(resolve(tmpdir(), 'shiye-uninstall-'));
const report = {status: 'running', headless: true, checks: [],
  fixture: 'Actual Chrome uninstall, with the uninstall destination explicitly replaced by loopback before uninstall; no production request.',
  limits: 'Not a production website deployment, store identity/review or email delivery test.'};
let browser;
try {
  browser = await puppeteer.launch({headless: true, userDataDir: scratch, ignoreDefaultArgs: ['--disable-extensions'],
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-first-run', '--no-default-browser-check', '--lang=en-US']});
  report.phase = 'load isolated extension';
  const extensionId = await browser.installExtension(resolve(root, 'extension'));
  // onInstalled opens the library after initializing settings; wait for that lifecycle
  // before replacing the destination, so the real hook cannot overwrite the fixture.
  await browser.waitForTarget(t => t.url() === `chrome-extension://${extensionId}/app.html`, {timeout: 15000});
  const target = await browser.waitForTarget(t => t.type() === 'service_worker', {timeout: 15000});
  const worker = await target.worker();
  report.phase = 'register loopback uninstall fixture';
  await worker.evaluate(value => chrome.runtime.setUninstallURL(value), url);
  report.phase = 'actual uninstall and destination';
  const destination = browser.waitForTarget(t => t.url() === url, {timeout: 15000})
    .then(target => ({target}), error => ({error}));
  await worker.evaluate(() => { void chrome.management.uninstallSelf({showConfirmDialog: false}); return true; }).catch(error => {
    if (!/closed|destroyed|Target/i.test(error.message)) throw error;
  });
  const outcome = await destination;
  if (outcome.error) throw outcome.error;
  const page = await outcome.target.page();
  await page.waitForSelector('#email');
  report.checks.push('actual isolated extension uninstall opens loopback survey');
  const external = [];
  page.on('request', r => { if (!r.url().startsWith(`http://127.0.0.1:${server.address().port}/`)) external.push(r.url()); });
  await page.setViewport({width: 360, height: 740});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.$eval('#reason', e => e.maxLength), 500);
  await page.click('#email');
  assert.ok(await page.$eval('#status', e => e.textContent.length));
  report.checks.push('mobile layout, 500-character limit, empty action stays on page');
  await page.type('#reason', 'Synthetic feedback only');
  const before = requests.length;
  const headings=new Set();
  for(const lang of ['en','zh-CN','zh-TW','de','es','fr','ja','pt-BR']){
    await page.select('#language',lang);
    assert.equal(await page.evaluate(()=>document.documentElement.lang),lang);
    assert.equal(await page.$eval('#reason',e=>e.value),'Synthetic feedback only');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),lang+' mobile layout');
    headings.add(await page.$eval('#heading',e=>e.textContent));
    await page.$eval('#reason',e=>{e.value='';});await page.click('#email');
    assert.ok(await page.$eval('#status',e=>e.textContent.length));
    await page.$eval('#reason',e=>{e.value='Synthetic feedback only';});
  }
  assert.equal(headings.size,8);assert.equal(requests.length,before);assert.deepEqual(external,[]);
  assert.equal(await page.evaluate(()=>localStorage.length),0);
  assert.ok(requests.every(r=>r.method==='GET'&&!r.url.includes('?')));
  report.checks.push('all8languages, draft preservation, mobile width, empty action, no upload/query identifiers/storage');
  report.requests = requests;
  report.status = 'passed';
} catch (error) { report.status = 'failed'; report.error = error.message; process.exitCode = 1; }
finally {
  if (browser) await browser.close();
  await new Promise(r => server.close(r));
  await rm(scratch, {recursive: true, force: true});
  await writeFile(resolve(root, 'artifacts/uninstall-verification.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
