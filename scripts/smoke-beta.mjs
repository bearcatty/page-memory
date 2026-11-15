// Local synthetic data only. Always headless; never connects to production.
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {mkdtemp, rm, readFile, readdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import puppeteer from 'puppeteer-core';

if (process.env.HEADLESS && process.env.HEADLESS !== '1') throw new Error('Headless required');
const {version: siteVersion} = JSON.parse(await readFile(new URL("../extension/manifest.json", import.meta.url), "utf8"));
const scratch = await mkdtemp(resolve(tmpdir(), 'shiye-beta-'));
const credentials = resolve(scratch, 'operators.json'), database = resolve(scratch, 'data');
const password = 'synthetic-browser-test-only-password';
const progressFile = resolve(scratch, 'progress.json');
await writeFile(progressFile, JSON.stringify({schema_version: 1, updated_at: new Date().toISOString(), maintainer: 'Synthetic local QA', public_version: siteVersion, goal: 'Synthetic reviewed milestone snapshot', milestones: [{name: 'Local feedback candidate', status: 'in_progress'}], board_ref: 'shiye-control/BOARD.md'}), {mode: 0o600});
const setup = spawnSync('python3', ['-c', 'from beta_service.ops import provision; import sys; provision(sys.argv[1], "counter", "metrics", sys.argv[2]); provision(sys.argv[1], "reviewer", "feedback", sys.argv[2])', credentials, password], {encoding: 'utf8'});
assert.equal(setup.status, 0, setup.stderr);
const server = spawn('python3', ['-m', 'beta_service.server', '--data-dir', database, '--site-dir', 'dist', '--port', '0', '--credentials', credentials, '--progress-file', progressFile], {stdio: ['ignore', 'pipe', 'pipe']});
let browser;
try {
  const port = await new Promise((ok, fail) => {
    const timeout = setTimeout(() => fail(new Error('Server startup timeout')), 5000);
    server.once('exit', code => { clearTimeout(timeout); fail(new Error(`Server exited ${code}`)); });
    server.stdout.on('data', data => { const match = String(data).match(/127\.0\.0\.1:(\d+)/); if (match) { clearTimeout(timeout); ok(Number(match[1])); } });
  });
  const origin = `http://127.0.0.1:${port}`;
  browser = await puppeteer.launch({headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-first-run', '--disable-background-networking']});
  const page = await browser.newPage();
  const external = [], posts = [];
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (!request.url().startsWith(origin + '/')) { external.push(request.url()); return request.abort(); }
    if (request.method() === 'POST') posts.push({url: request.url(), body: request.postData()});
    return request.continue();
  });
  if (process.argv.includes('--demo-only')) {
    await page.goto(origin + '/demo/');
    const frameElement = await page.waitForSelector('iframe.demo-frame');
    await frameElement.scrollIntoView();
    const frame = await frameElement.contentFrame();
    await frame.waitForFunction(() => document.querySelector('#result-count')?.textContent.includes('演示数据'), {polling: 100});
    assert.equal(await frame.$eval('#tab-memory-panel', element => element.hidden), true);
    assert.deepEqual(posts, []); assert.deepEqual(external, []);
    console.log('PASS integrated demo: imported extension modules load, sample-only workspace, no API or external traffic');
  } else if (process.argv.includes('--disabled')) {
    await page.goto(origin + '/feedback/');
    assert.equal(await page.$eval('button[type=submit]', e => e.disabled), true);
    assert.match(await page.$eval('#beta-feedback-status', e => e.textContent), /尚未开放/);
    await page.goto(origin + '/download/');
    assert.equal(await page.$eval('#beta-download-consent', e => e.disabled), true);
    const zip = await page.$eval('a[download][href*="/downloads/"]', e => e.href);
    assert.equal((await fetch(zip)).status, 200);
    assert.deepEqual(posts, []); assert.deepEqual(external, []);
    console.log('PASS default-disabled build: form unavailable truthfully, no API traffic, direct ZIP remains public');
  } else {
  const status = () => page.$eval('#beta-feedback-status', element => element.textContent);
  await page.goto(origin + '/feedback/');
  assert.equal(posts.length, 0);
  assert.equal(await page.$eval('input[name=diagnostics]', e => e.checked), false);
  assert.equal(await page.$eval('button[type=submit]', e => e.disabled), false, 'Build BETA_API_BASE=/api/v1 for enabled smoke');
  await page.type('textarea[name=message]', 'Synthetic anonymous browser feedback');
  await page.click('button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#beta-feedback-status').textContent.includes('反馈已收到'));
  const firstReceipt = await status(); assert.match(firstReceipt, /F-[0-9a-f-]{36}/);
  let payload = JSON.parse(posts[0].body);
  assert.deepEqual(Object.keys(payload).sort(), ['category', 'message', 'request_id', 'schema_version']);
  console.log('PASS anonymous form: no auto request, durable real receipt, no implicit diagnostics');

  await page.click('#beta-feedback-new');
  await page.type('textarea[name=message]', 'Synthetic lost-response retry');
  await page.type('input[name=email]', 'synthetic@example.invalid');
  await page.click('input[name=diagnostics]');
  await page.evaluate(() => {
    const original = window.fetch; let dropped = false;
    window.fetch = async (...args) => {
      const response = await original(...args);
      if (!dropped && String(args[0]).endsWith('/feedback')) { dropped = true; throw new TypeError('Synthetic lost response after commit'); }
      return response;
    };
  });
  await page.click('button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#beta-feedback-status').textContent.includes('未取得成功回执'));
  const failedPayload = posts.at(-1).body;
  assert.equal(await page.$eval('textarea[name=message]', e => e.disabled), true);
  await page.reload();
  assert.match(await status(), /上次结果未确认/);
  await page.click('button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#beta-feedback-status').textContent.includes('反馈已收到'));
  assert.equal(posts.at(-1).body, failedPayload);
  payload = JSON.parse(failedPayload); assert.equal(payload.email, 'synthetic@example.invalid'); assert.ok(payload.platform); assert.equal(payload.version, siteVersion);
  console.log('PASS committed response lost: honest failure, reload draft, same request ID retry');

  // Offline before sending: no fake receipt and a retry remains possible.
  await page.click('#beta-feedback-new');
  await page.type('textarea[name=message]', 'Synthetic offline draft');
  await page.evaluate(() => { window.fetch = async () => { throw new TypeError('offline'); }; });
  await page.click('button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#beta-feedback-status').textContent.includes('未取得成功回执'));
  assert.equal(await page.$eval('textarea[name=message]', e => e.value), 'Synthetic offline draft');
  console.log('PASS offline: draft preserved and no fake success');

  await page.goto(origin + '/download/');
  const downloadPosts = () => posts.filter(p => p.url.endsWith('/download-clicks'));
  assert.equal(await page.$eval('#beta-download-consent', e => e.checked), false);
  const cdp = await browser.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', {behavior: 'allow', downloadPath: resolve(scratch, 'downloads')});
  const download = 'a[download][href*="/downloads/"]';
  await page.click(download); assert.equal(downloadPosts().length, 0);
  await page.click('#beta-download-consent');
  const recorded = page.waitForResponse(r => r.url().endsWith('/download-clicks'));
  await page.click(download); assert.equal((await recorded).status(), 200);
  assert.deepEqual(Object.keys(JSON.parse(downloadPosts()[0].body)).sort(), ['click_id', 'schema_version', 'version']);
  await page.click('#beta-download-consent');
  const count = downloadPosts().length;
  await page.click(download); assert.equal(downloadPosts().length, count);
  await page.click('#beta-download-consent');
  await page.evaluate(() => { window.fetch = async () => { throw new TypeError('offline'); }; });
  await page.click(download);
  assert.ok((await readdir(resolve(scratch, 'downloads'))).length > 0);
  console.log('PASS direct download: opt-in only, allowlist, withdrawal, offline cannot block ZIP');

  await page.goto(origin + '/ops/feedback');
  assert.match(await page.content(), /authentication_required/);
  await page.goto(origin + '/ops/login');
  await page.type('[name=username]', 'counter'); await page.type('[name=password]', password);
  await Promise.all([page.waitForNavigation(), page.click('button')]);
  assert.match(await page.content(), /运营总览/);
  assert.match(await page.content(), /未连接/);
  assert.ok((await page.content()).includes(siteVersion));
  await page.goto(origin + '/ops/progress');
  assert.match(await page.content(), /Synthetic reviewed milestone snapshot/);
  await page.goto(origin + '/ops/metrics');
  assert.match(await page.content(), /同意样本统计/);
  assert.ok(!(await page.content()).includes('synthetic@example.invalid'));
  await page.goto(origin + '/ops/feedback'); assert.match(await page.content(), /forbidden/);
  await page.goto(origin + '/ops/login'); await page.type('[name=username]', 'reviewer'); await page.type('[name=password]', password);
  await Promise.all([page.waitForNavigation(), page.click('button')]);
  assert.match(await page.content(), /运营总览/);
  await page.goto(origin + '/ops/feedback');
  assert.match(await page.content(), /Synthetic anonymous browser feedback/);
  assert.match(await page.content(), /synthetic@example.invalid/);
  assert.equal(await page.$$eval('article', items => items.length), 2, 'lost-response retry must not create extra feedback');
  await page.type('article textarea[name=note]', 'Synthetic internal note <script>test</script>');
  await Promise.all([page.waitForNavigation(), page.click('article form[action="/ops/note"] button')]);
  assert.equal(await page.$eval('article textarea[name=note]', e => e.value), 'Synthetic internal note <script>test</script>');
  assert.ok(!(await page.content()).includes('<script>test</script>'));
  const latest = await page.$('article');
  await page.select('article [name=status]', 'triaged');
  await Promise.all([page.waitForNavigation(), latest.$eval('form[action="/ops/status"] button', b => b.click())]);
  assert.equal(await page.$eval('article select', e => e.value), 'triaged');
  await page.click('article form[action="/ops/delete"] input[type=checkbox]');
  await Promise.all([page.waitForNavigation(), page.click('article form[action="/ops/delete"] button')]);
  assert.equal(await page.$$eval('article', items => items.length), 1);
  await Promise.all([page.waitForNavigation(), page.click('form[action="/ops/logout"] button')]);
  await page.goto(origin + '/ops/feedback'); assert.match(await page.content(), /authentication_required/);
  console.log('PASS protected pages: overview/sources/progress, role isolation, durable note/status/delete, logout');
  assert.deepEqual(external, [], 'Browser must stay loopback-only');
  for (const file of ['index.html', 'feedback/index.html', 'download/index.html']) {
    const html = await readFile(resolve('dist', file), 'utf8');
    assert.ok(!html.includes('synthetic@example.invalid') && !html.includes(password));
  }
  console.log('PASS no unexpected external traffic or synthetic PII/credentials in static HTML');
  }
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
  await new Promise(ok => server.exitCode !== null ? ok() : server.once('exit', ok));
  await rm(scratch, {recursive: true, force: true});
}
