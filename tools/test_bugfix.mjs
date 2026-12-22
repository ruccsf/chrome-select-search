/**
 * 回归测试：
 * 1) 录制快捷键后按 Esc 应清除该引擎的快捷键（变为「未设置/点击录制」）。
 * 2) popup 渲染 data:image 图标时应生成 <img>，不得把 base64 作为文字显示。
 *
 * 用法：node tools/test_bugfix.mjs
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const EXT = resolve('C:/Users/Administrator/Desktop/ruccsf/右键搜');
const CHROME = 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe';
const CDP_PORT = 9341;
const profile = mkdtempSync(join(tmpdir(), 'rs-bugfix-'));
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

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
  '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'
], { stdio: 'ignore' });

const conns = [];
try {
  const version = await waitFor(async () => {
    try { const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`); return await r.json(); } catch { return null; }
  }, 20000, 'Chrome CDP');
  const browser = connect(version.webSocketDebuggerUrl); conns.push(browser); await browser.ready;
  const loaded = await browser.send('Extensions.loadUnpacked', { path: EXT.replace(/\\/g, '/') });
  if (loaded.error) throw new Error('扩展加载失败: ' + loaded.error.message);
  const extId = loaded.result.id;
  console.log('扩展已加载:', extId);

  /* ---------- 场景 1：Esc 清除快捷键 ---------- */
  const optTarget = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?chrome-extension://${extId}/options.html`, { method: 'PUT' })).json();
  await sleep(1200);
  const opt = connect(optTarget.webSocketDebuggerUrl); conns.push(opt); await opt.ready;
  const evalOpt = async (expression) => {
    const r = await opt.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return r.result.result.value;
  };

  // 展开第一行（百度，默认带 Alt+S）
  await evalOpt(`document.querySelector('#engineList [data-op="engine-edit"]').click()`);
  await sleep(250);
  const before = await evalOpt(`document.querySelector('#engineList .engine-hotkey').textContent`);
  console.log('展开后录制按钮:', before);
  if (before !== 'Alt+S') throw new Error('初始快捷键不是 Alt+S: ' + before);

  // 进入录制后按 Esc
  await evalOpt(`document.querySelector('#engineList .engine-hotkey').click()`);
  await sleep(200);
  const rec = await evalOpt(`document.querySelector('#engineList .engine-hotkey').textContent`);
  if (rec !== '请按键…') throw new Error('未进入录制态: ' + rec);
  await opt.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await sleep(300);
  const after = await evalOpt(`document.querySelector('#engineList .engine-hotkey').textContent`);
  const chip = await evalOpt(`document.querySelector('#engineList .row .chip')?.textContent`);
  const status = await evalOpt(`document.getElementById('status').textContent`);
  console.log('Esc 后录制按钮:', after, '| 摘要 chip:', chip, '| 状态:', status);
  if (after !== '点击录制') throw new Error('Esc 未清除快捷键，按钮仍为: ' + after);
  if (chip !== '未设置') throw new Error('Esc 未清除快捷键，摘要仍为: ' + chip);

  // 保存后确认存储里 hotkey 为空
  await evalOpt(`document.getElementById('saveBtn').click()`);
  await sleep(400);
  const savedHotkey = await evalOpt(`chrome.storage.local.get('rsSettings').then(d => d.rsSettings.engines.find(e => e.id === 'baidu').hotkey || '')`);
  console.log('保存后百度 hotkey:', JSON.stringify(savedHotkey));
  if (savedHotkey) throw new Error('保存后快捷键未被清除: ' + savedHotkey);

  /* ---------- 场景 2：popup 的 data:image 图标 ---------- */
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await evalOpt(`chrome.storage.local.get('rsSettings').then(d => {
    const s = d.rsSettings;
    s.engines[1].icon = ${JSON.stringify(png)};
    s.engines[1].iconText = 'G';
    return chrome.storage.local.set({ rsSettings: s });
  })`);
  await sleep(300);

  const popTarget = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?chrome-extension://${extId}/popup.html`, { method: 'PUT' })).json();
  await sleep(1200);
  const pop = connect(popTarget.webSocketDebuggerUrl); conns.push(pop); await pop.ready;
  const evalPop = async (expression) => {
    const r = await pop.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return r.result.result.value;
  };
  const info = await evalPop(`(() => {
    const btns = [...document.querySelectorAll('.engine-btn')];
    return JSON.stringify(btns.map(b => {
      const ic = b.querySelector('.engine-icon');
      const img = ic.querySelector('img');
      return { name: b.querySelector('.engine-name').textContent,
               text: ic.textContent.slice(0, 30), hasImg: !!img,
               imgOk: img ? img.src.startsWith('data:image/') : false };
    }));
  })()`);
  console.log('popup 引擎渲染:', info);
  const arr = JSON.parse(info);
  const google = arr.find(x => x.name === 'Google');
  if (!google || !google.hasImg || google.text !== '') throw new Error('popup 未把 data:image 渲染为图片');
  const baidu = arr.find(x => x.name === '百度');
  if (baidu.text !== '百') throw new Error('纯文字图标渲染异常: ' + JSON.stringify(baidu));

  console.log('PASS Esc 可清除快捷键，且 popup 图标渲染正常');
} catch (e) {
  console.error('FAIL', e.message);
  process.exitCode = 1;
} finally {
  conns.forEach(c => c.close());
  chrome.kill();
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
