/**
 * 诊断：完整模拟用户操作路径
 * 设置页录制快捷键 → 点保存 → 回页面按快捷键 → 检查搜索标签页。
 * 现有测试均直接写 storage，绕过设置页保存，此脚本专门覆盖该环节。
 *
 * 用法：node tools/test_settings_flow.mjs
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';

const EXT = resolve('C:/Users/Administrator/Desktop/ruccsf/右键搜');
const CHROME = 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe';
const CDP_PORT = 9338;
const WEB_PORT = 8767;
const profile = mkdtempSync(join(tmpdir(), 'rs-flow-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

const web = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><html><body><p id="t">测试文字</p></body></html>');
});
await new Promise((r) => web.listen(WEB_PORT, '127.0.0.1', r));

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
  const extId = loaded.result.id;
  console.log('扩展已加载:', extId);

  const optTarget = await (await fetch(
    `http://127.0.0.1:${CDP_PORT}/json/new?chrome-extension://${extId}/options.html`, { method: 'PUT' }
  )).json();
  await sleep(1200);
  const opt = connect(optTarget.webSocketDebuggerUrl); conns.push(opt); await opt.ready;

  const evalOpt = async (expression) => {
    const r = await opt.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return r.result.result.value;
  };

  console.log('初始按钮:', await evalOpt(`document.querySelector('#engineList .engine-hotkey').textContent`));

  // 通过 UI 把引擎 URL 改为本地地址，排除百度反爬重定向对判断的干扰
  await evalOpt(`document.querySelector('#engineList [data-op="engine-edit"]').click()`);
  await sleep(200);
  await evalOpt(`(() => {
    const input = document.querySelector('#engineList .f-url');
    input.value = 'http://127.0.0.1:${WEB_PORT}/search?q={q}';
    return input.value;
  })()`);
  await evalOpt(`document.querySelector('#engineList [data-op="engine-save"]').click()`);
  await sleep(300);
  console.log('改URL后:', await evalOpt(`document.querySelector('#engineList .url').textContent`));

  await evalOpt(`document.querySelector('#engineList .engine-hotkey').click()`);
  await sleep(200);
  console.log('点击录制后:', await evalOpt(`document.querySelector('#engineList .engine-hotkey').textContent`));

  await opt.send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 2, key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17 });
  await opt.send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 10, key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, nativeVirtualKeyCode: 16 });
  await opt.send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 10, key: '1', code: 'Digit1', windowsVirtualKeyCode: 49, nativeVirtualKeyCode: 49, text: '1' });
  await sleep(300);
  const btnText = await evalOpt(`document.querySelector('#engineList .engine-hotkey').textContent`);
  console.log('录制后按钮:', btnText);
  if (btnText !== 'Ctrl+Shift+1') throw new Error('录制失败: ' + btnText);

  await evalOpt(`document.getElementById('saveBtn').click()`);
  await sleep(500);
  const status = await evalOpt(`document.getElementById('status').textContent`);
  console.log('保存状态:', status);
  if (!status.includes('已保存')) throw new Error('保存失败: ' + status);

  const saved = await evalOpt(`chrome.storage.local.get('rsSettings').then(d => JSON.stringify(d.rsSettings.engines.map(e => ({id:e.id, name:e.name, hotkey:e.hotkey || ''}))))`);
  console.log('已保存配置:', saved);

  const compat = await evalOpt(`chrome.runtime.sendMessage({action:'getSettings'}).then(s => JSON.stringify(s.hotkeys))`);
  console.log('兼容 hotkeys:', compat);
  if (!compat.includes('Ctrl+Shift+1')) throw new Error('getSettings 未返回兼容 hotkeys，旧版内容脚本将失效');

  opt.close();
  await fetch(`http://127.0.0.1:${CDP_PORT}/json/close/${optTarget.id}`);

  const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === 'page');
  const page = connect(pageTarget.webSocketDebuggerUrl); conns.push(page); await page.ready;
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

  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 10, key: '1', code: 'Digit1', windowsVirtualKeyCode: 49, nativeVirtualKeyCode: 49, text: '1' });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 10, key: '1', code: 'Digit1', windowsVirtualKeyCode: 49, nativeVirtualKeyCode: 49 });
  await sleep(1500);

  const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  console.log('所有标签页:', list.filter((t) => t.type === 'page').map((t) => t.url.slice(0, 100)).join(' | '));
  const hit = list.find((t) => t.url && t.url.startsWith(`http://127.0.0.1:${WEB_PORT}/search?q=`));
  if (hit) console.log('PASS 设置后快捷键生效:', hit.url);
  else throw new Error('设置后按快捷键未打开搜索页');
} catch (e) {
  console.error('FAIL', e.message);
  process.exitCode = 1;
} finally {
  conns.forEach((c) => c.close());
  chrome.kill();
  await new Promise((r) => web.close(r));
  rmSync(profile, { recursive: true, force: true });
}
