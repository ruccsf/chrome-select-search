/**
 * 回归测试：验证快捷键录制不会被单个修饰键提前结算。
 * 场景：点击「录制」→ 依次按 Ctrl、Shift、1 → 期望得到 Ctrl+Shift+1。
 *
 * 用法：node tools/test_recording.mjs
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const EXT = resolve('C:/Users/Administrator/Desktop/ruccsf/右键搜');
const CHROME = 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe';
const CDP_PORT = 9334;
const profile = mkdtempSync(join(tmpdir(), 'rs-record-'));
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
let opts;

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

  const target = await (await fetch(
    `http://127.0.0.1:${CDP_PORT}/json/new?chrome-extension://${extId}/options.html`,
    { method: 'PUT' }
  )).json();
  await sleep(1200);
  opts = connectDebugger(target.webSocketDebuggerUrl);
  await opts.ready;

  const readState = async () => {
    const r = await opts.send('Runtime.evaluate', {
      expression: `(() => {
        const b = document.querySelector('#engineList .engine-hotkey');
        return JSON.stringify({ btn: b ? b.textContent : null, combo: b ? b.textContent : null });
      })()`,
      returnByValue: true
    });
    return JSON.parse(r.result.result.value);
  };

  const initial = await readState();
  if (!initial.btn) throw new Error('设置页未渲染录制按钮');

  await opts.send('Runtime.evaluate', {
    expression: `document.querySelector('#engineList .engine-hotkey').click()`
  });
  await sleep(200);
  let state = await readState();
  console.log('点击录制后:', JSON.stringify(state));
  if (state.btn !== '请按键…') throw new Error('未进入录制状态');
  if (state.combo === 'Ctrl+Control') throw new Error('按 Ctrl 已被提前录入');

  // Ctrl 单独按下（CDP 修饰位：Ctrl=2）
  await opts.send('Input.dispatchKeyEvent', {
    type: 'keyDown', modifiers: 2, key: 'Control', code: 'ControlLeft',
    windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17
  });
  await sleep(200);
  state = await readState();
  console.log('按 Ctrl 后:', JSON.stringify(state));
  if (state.btn !== '请按键…') throw new Error('Ctrl 提前结束录制');

  // 按住 Ctrl 再按 Shift（修饰位 2+8=10）
  await opts.send('Input.dispatchKeyEvent', {
    type: 'keyDown', modifiers: 10, key: 'Shift', code: 'ShiftLeft',
    windowsVirtualKeyCode: 16, nativeVirtualKeyCode: 16
  });
  await sleep(200);
  state = await readState();
  console.log('按 Ctrl+Shift 后:', JSON.stringify(state));
  if (state.btn !== '请按键…') throw new Error('Shift 提前结束录制');

  // 按下主键 1
  await opts.send('Input.dispatchKeyEvent', {
    type: 'keyDown', modifiers: 10, key: '1', code: 'Digit1',
    windowsVirtualKeyCode: 49, nativeVirtualKeyCode: 49, text: '1'
  });
  await sleep(300);
  state = await readState();
  console.log('按 Ctrl+Shift+1 后:', JSON.stringify(state));
  if (state.combo !== 'Ctrl+Shift+1') throw new Error('组合键录制结果错误: ' + state.combo);

  console.log('PASS 录制结果为 Ctrl+Shift+1，且修饰键不会提前结算');
} catch (error) {
  console.error('FAIL', error.message);
  process.exitCode = 1;
} finally {
  if (opts) opts.close();
  if (browser) browser.close();
  chrome.kill();
  rmSync(profile, { recursive: true, force: true });
}
