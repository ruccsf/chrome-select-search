/**
 * 验证 Referer 注入规则：让 bt1207gv.top 的搜索请求进入自动挑战流程，
 * 并在挑战通过后停留在搜索结果页。
 *
 * 用法：node tools/test_referer.mjs
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';

const EXT = resolve('C:/Users/Administrator/Desktop/ruccsf/右键搜');
const CHROME = 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe';
const CDP_PORT = 9335;
const WEB_PORT = 8766;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const profile = mkdtempSync(join(tmpdir(), 'rs-referer-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 30000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await fn();
    if (value) return value;
    await sleep(500);
  }
  throw new Error('timeout waiting for ' + label);
}

function connectDebugger(url) {
  const ws = new WebSocket(url);
  const pending = new Map();
  let seq = 0;
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  };
  return {
    ready: new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; }),
    send(method, params = {}) {
      return new Promise((resolve) => {
        const id = ++seq; pending.set(id, resolve);
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    close() { ws.close(); }
  };
}

const web = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><html><body><p id="t">开心家族</p></body></html>');
});
await new Promise((r) => web.listen(WEB_PORT, '127.0.0.1', r));

const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${CDP_PORT}`,
  `--user-data-dir=${profile}`,
  '--enable-unsafe-extension-debugging',
  `--user-agent=${UA}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-gpu',
  'about:blank'
], { stdio: 'ignore' });

let browser;
let options;
let page;

try {
  const version = await waitFor(async () => {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      return await r.json();
    } catch { return null; }
  }, 20000, 'Chrome CDP');

  browser = connectDebugger(version.webSocketDebuggerUrl);
  await browser.ready;
  const loaded = await browser.send('Extensions.loadUnpacked', { path: EXT.replace(/\\/g, '/') });
  if (loaded.error) throw new Error('扩展加载失败: ' + loaded.error.message);
  const extId = loaded.result.id;

  const settings = {
    engines: [{ id: 'bt', name: 'BT1207', url: 'https://bt1207gv.top/search?keyword={q}', icon: 'BT', injectReferer: true, hotkey: 'Alt+S' }],
    defaultEngineId: 'bt',
    openIn: 'newTab',
    showToast: false
  };
  const optTarget = await (await fetch(
    `http://127.0.0.1:${CDP_PORT}/json/new?chrome-extension://${extId}/options.html`,
    { method: 'PUT' }
  )).json();
  await sleep(1000);
  options = connectDebugger(optTarget.webSocketDebuggerUrl);
  await options.ready;
  await options.send('Runtime.evaluate', {
    expression: `chrome.storage.local.set({rsSettings: ${JSON.stringify(settings)}})`
  });
  await sleep(300);
  options.close();
  await fetch(`http://127.0.0.1:${CDP_PORT}/json/close/${optTarget.id}`);

  const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === 'page');
  page = connectDebugger(pageTarget.webSocketDebuggerUrl);
  await page.ready;
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/test.html` });
  await sleep(1200);

  await page.send('Runtime.evaluate', {
    expression: `(() => {
      const p = document.getElementById('t');
      const r = document.createRange(); r.selectNodeContents(p);
      const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
      document.body.focus();
    })()`
  });
  await page.send('Input.dispatchKeyEvent', {
    type: 'keyDown', modifiers: 1, key: 's', code: 'KeyS',
    windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83
  });
  await page.send('Input.dispatchKeyEvent', {
    type: 'keyUp', modifiers: 1, key: 's', code: 'KeyS',
    windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83
  });

  for (let i = 0; i < 8; i++) {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    console.log('t+' + (i * 2) + 's:', list.filter(t => t.type === 'page').map(t => t.url.slice(0, 110)).join(' | '));
    await sleep(2000);
  }

  const resultTarget = await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    return list.find((t) => t.type === 'page' && t.url.startsWith('https://bt1207gv.top/search?keyword='));
  }, 30000, '搜索结果标签页');

  await sleep(1500);
  const check = connectDebugger(resultTarget.webSocketDebuggerUrl);
  await check.ready;
  const res = await check.send('Runtime.evaluate', {
    expression: `JSON.stringify({url: location.href, title: document.title, len: document.body.innerText.length})`,
    returnByValue: true
  });
  const info = JSON.parse(res.result.result.value);
  console.log('最终页面:', JSON.stringify(info));
  if (info.title.includes('磁力链接与种子') && info.len > 500) {
    console.log('PASS 自动挑战通过，搜索结果页正常加载');
  } else {
    throw new Error('未到达搜索结果页');
  }
  check.close();
} catch (error) {
  console.error('FAIL', error.message);
  process.exitCode = 1;
} finally {
  if (options) options.close();
  if (page) page.close();
  if (browser) browser.close();
  chrome.kill();
  await new Promise((r) => web.close(r));
  rmSync(profile, { recursive: true, force: true });
}
