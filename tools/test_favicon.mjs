/**
 * 测试：favicon 自动抓取
 * 用本地 HTTP 服务提供图标，覆盖三种路径：
 *   1) 首页 <link rel=icon> 命中
 *   2) 无 link 时回退 /favicon.ico
 *   3) 无效 URL 安全失败
 * 并验证设置页「刷新图标」按钮能把 data URL 写入引擎。
 *
 * 用法：node tools/test_favicon.mjs
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';

const EXT = resolve('C:/Users/Administrator/Desktop/ruccsf/右键搜');
const CHROME = 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe';
const CDP_PORT = 9340;
const WEB_PORT = 8770;
const WEB_PORT_NOICON = 8771;
const profile = mkdtempSync(join(tmpdir(), 'rs-favicon-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1x1 红色 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64'
);

const web = createServer((req, res) => {
  if (req.url === '/icon.png' || req.url === '/favicon.ico') {
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': PNG.length });
    res.end(PNG);
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><html><head><link rel="icon" href="/icon.png" type="image/png"></head><body>x</body></html>');
});
await new Promise((r) => web.listen(WEB_PORT, '127.0.0.1', r));

// 另一个站点：首页无 link，仅靠 /favicon.ico 回退
const webNoLink = createServer((req, res) => {
  if (req.url === '/favicon.ico') {
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': PNG.length });
    res.end(PNG);
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><html><head><title>no link</title></head><body>x</body></html>');
});
await new Promise((r) => webNoLink.listen(WEB_PORT_NOICON, '127.0.0.1', r));

async function waitFor(fn, timeout = 15000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = await fn(); if (v) return v; await sleep(250);
  }
  throw new Error('timeout ' + label);
}
function connect(url) {
  const ws = new WebSocket(url);
  const pending = new Map(); let seq = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  return {
    ready: new Promise((r, j) => { ws.onopen = r; ws.onerror = j; }),
    send(method, params = {}) {
      return new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
    },
    close() { ws.close(); }
  };
}

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
  '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'
], { stdio: 'ignore' });

const conns = [];
try {
  const version = await waitFor(async () => {
    try { const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`); return await r.json(); } catch { return null; }
  });
  const browser = connect(version.webSocketDebuggerUrl); conns.push(browser); await browser.ready;
  const loaded = await browser.send('Extensions.loadUnpacked', { path: EXT.replace(/\\/g, '/') });
  if (loaded.error) throw new Error('扩展加载失败: ' + loaded.error.message);
  const extId = loaded.result.id;

  const optTarget = await (await fetch(
    `http://127.0.0.1:${CDP_PORT}/json/new?chrome-extension://${extId}/options.html`, { method: 'PUT' }
  )).json();
  await sleep(1200);
  const opt = connect(optTarget.webSocketDebuggerUrl); conns.push(opt); await opt.ready;
  const evalOpt = async (expression) => {
    const r = await opt.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.text);
    return r.result.result.value;
  };

  // 场景1：<link rel=icon> 命中
  const r1 = JSON.parse(await evalOpt(`chrome.runtime.sendMessage({action:'fetchFavicon',url:'http://127.0.0.1:${WEB_PORT}/'}).then(s=>JSON.stringify(s))`));
  console.log('场景1 link图标:', r1.ok, r1.source || r1.reason);
  if (!r1.ok || !r1.dataUrl || !r1.dataUrl.startsWith('data:image/png;base64,')) throw new Error('link 图标抓取失败');
  if (!r1.source.endsWith('/icon.png')) throw new Error('未命中 link rel=icon');

  // 场景2：无 link，回退 /favicon.ico
  const r2 = JSON.parse(await evalOpt(`chrome.runtime.sendMessage({action:'fetchFavicon',url:'http://127.0.0.1:${WEB_PORT_NOICON}/'}).then(s=>JSON.stringify(s))`));
  console.log('场景2 回退favicon:', r2.ok, r2.source || r2.reason);
  if (!r2.ok || !r2.source.endsWith('/favicon.ico')) throw new Error('回退 favicon.ico 失败');

  // 场景3：无效 URL 安全失败
  const r3 = JSON.parse(await evalOpt(`chrome.runtime.sendMessage({action:'fetchFavicon',url:'not a url'}).then(s=>JSON.stringify(s))`));
  console.log('场景3 无效URL:', r3.ok, r3.reason);
  if (r3.ok) throw new Error('无效 URL 不应成功');

  // 场景4：设置页「刷新图标」按钮写入 data URL
  await evalOpt(`document.querySelector('#engineList .row[data-index="0"] .row-head').click()`);
  await sleep(200);
  await evalOpt(`(() => {
    const input = document.querySelector('#engineList .row[data-index="0"] .f-url');
    input.value = 'http://127.0.0.1:${WEB_PORT}/search?q={q}';
    return input.value;
  })()`);
  await evalOpt(`document.querySelector('#engineList .row[data-index="0"] [data-op="engine-save"]').click()`);
  await sleep(200);
  await evalOpt(`document.querySelector('#engineList .row[data-index="0"] .row-head').click()`);
  await sleep(200);
  await evalOpt(`document.querySelector('#engineList .row[data-index="0"] [data-op="engine-favicon"]').click()`);
  await waitFor(async () => {
    const v = await evalOpt(`document.querySelector('#engineList .row[data-index="0"] .icon img') ? 'img' : ''`);
    return v === 'img';
  }, 8000, '图标刷新');
  const icon = await evalOpt(`(() => {
    const img = document.querySelector('#engineList .row[data-index="0"] .icon img');
    return img ? img.src.slice(0, 22) : '';
  })()`);
  console.log('场景4 刷新图标:', icon);
  if (!icon.startsWith('data:image/png;base64,')) throw new Error('刷新按钮未写入 data URL 图标');

  console.log('PASS favicon 抓取与刷新全部通过');
} catch (e) {
  console.error('FAIL', e.message);
  process.exitCode = 1;
} finally {
  conns.forEach((c) => c.close());
  chrome.kill();
  await new Promise((r) => web.close(r));
  await new Promise((r) => webNoLink.close(r));
  rmSync(profile, { recursive: true, force: true });
}
