/**
 * 冒烟测试：以无头 Chrome 加载本扩展，模拟「选中文字 + Alt+S」，
 * 验证是否真的打开搜索引擎标签页。
 *
 * 背景：Chrome 137+ 品牌版移除了 --load-extension，因此改用 CDP 的
 * Extensions.loadUnpacked。测试前把引擎改为本地地址，避免外网验证码干扰。
 *
 * 用法：node tools/smoke_test.mjs
 * 需要 Node 18+（内置 fetch / WebSocket）。
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';

const EXT = resolve('C:/Users/Administrator/Desktop/ruccsf/右键搜');
const CHROME = 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe';
const CDP_PORT = 9333;
const WEB_PORT = 8765;
const profile = mkdtempSync(join(tmpdir(), 'rs-chrome-'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 15000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await fn();
    if (value) return value;
    await sleep(250);
  }
  throw new Error('timeout waiting for ' + label);
}

function connectDebugger(url) {
  const ws = new WebSocket(url);
  const pending = new Map();
  let seq = 0;
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
  return {
    ready: new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; }),
    send(method, params = {}) {
      return new Promise((resolve) => {
        const id = ++seq;
        pending.set(id, resolve);
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    close() { ws.close(); }
  };
}

const web = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><html><body><p id="t">人工智能 大模型 测试文本</p></body></html>');
});
await new Promise((r) => web.listen(WEB_PORT, '127.0.0.1', r));

const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${CDP_PORT}`,
  `--user-data-dir=${profile}`,
  '--enable-unsafe-extension-debugging',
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
  console.log('Chrome:', version.Browser);

  browser = connectDebugger(version.webSocketDebuggerUrl);
  await browser.ready;
  console.log('已连接浏览器调试通道');

  const loaded = await browser.send('Extensions.loadUnpacked', { path: EXT.replace(/\\/g, '/') });
  console.log('扩展加载响应已收到');
  if (loaded.error) throw new Error('扩展加载失败: ' + loaded.error.message);
  const extId = loaded.result.id;
  console.log('扩展已加载:', extId);

  // 用本地搜索引擎覆盖配置，保证测试确定性
  const settings = {
    engines: [{ id: 'local', name: '本地测试', url: `http://127.0.0.1:${WEB_PORT}/search?q={q}`, icon: 'T', hotkey: 'Alt+S' }],
    defaultEngineId: 'local',
    openIn: 'newTab',
    showToast: true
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
  if (!pageTarget) throw new Error('未找到页面目标');
  page = connectDebugger(pageTarget.webSocketDebuggerUrl);
  await page.ready;
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/test.html` });
  await sleep(1500);

  const selected = await page.send('Runtime.evaluate', {
    expression: `(() => {
      const p = document.getElementById('t');
      const r = document.createRange();
      r.selectNodeContents(p);
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(r);
      document.body.focus();
      return s.toString();
    })()`,
    returnByValue: true
  });
  const text = selected.result.result.value;
  console.log('选中文字:', text);
  if (!text) throw new Error('选中文字失败');

  await page.send('Input.dispatchKeyEvent', {
    type: 'keyDown', modifiers: 1, key: 's', code: 'KeyS',
    windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83
  });
  await page.send('Input.dispatchKeyEvent', {
    type: 'keyUp', modifiers: 1, key: 's', code: 'KeyS',
    windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83
  });

  const tab = await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    return list.find((t) => t.url && t.url.startsWith(`http://127.0.0.1:${WEB_PORT}/search?q=`));
  }, 10000, '搜索标签页');

  console.log('PASS 搜索标签页已打开:', tab.url);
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
