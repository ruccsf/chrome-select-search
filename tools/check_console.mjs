/** 捕获扩展运行时控制台异常：页面内容脚本 + 后台 Service Worker。 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';

const EXT = resolve('C:/Users/Administrator/Desktop/ruccsf/右键搜');
const CHROME = 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe';
const CDP_PORT = 9336;
const WEB_PORT = 8767;
const profile = mkdtempSync(join(tmpdir(), 'rs-console-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 20000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = await fn(); if (v) return v; await sleep(250);
  }
  throw new Error('timeout ' + label);
}

function connect(url, label) {
  const errors = [];
  const ws = new WebSocket(url);
  const pending = new Map(); let seq = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      errors.push(`[${label}] 异常: ${d.text} | ${d.exception && d.exception.description || ''} @${d.url || ''}:${d.lineNumber}`);
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push(`[${label}] console.error: ${m.params.args.map(a => a.value || a.description).join(' ')}`);
    }
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      errors.push(`[${label}] log: ${m.params.entry.text}`);
    }
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  return {
    errors,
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
  const browser = connect(version.webSocketDebuggerUrl, 'browser');
  conns.push(browser); await browser.ready;
  const loaded = await browser.send('Extensions.loadUnpacked', { path: EXT.replace(/\\/g, '/') });
  const extId = loaded.result.id;

  const optTarget = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?chrome-extension://${extId}/options.html`, { method: 'PUT' })).json();
  await sleep(1000);
  const opt = connect(optTarget.webSocketDebuggerUrl, 'options');
  conns.push(opt); await opt.ready;
  await opt.send('Runtime.enable'); await opt.send('Log.enable');

  const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const sw = targets.find(t => t.type === 'service_worker' && t.url.includes(extId));
  if (sw) {
    const worker = connect(sw.webSocketDebuggerUrl, 'service_worker');
    conns.push(worker); await worker.ready;
    await worker.send('Runtime.enable'); await worker.send('Log.enable');
  }

  const pageTarget = targets.find(t => t.type === 'page');
  const page = connect(pageTarget.webSocketDebuggerUrl, 'page');
  conns.push(page); await page.ready;
  await page.send('Runtime.enable'); await page.send('Log.enable'); await page.send('Page.enable');
  await page.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/test.html` });
  await sleep(1500);

  await page.send('Runtime.evaluate', {
    expression: `(() => { const p=document.getElementById('t'); const r=document.createRange(); r.selectNodeContents(p); const s=window.getSelection(); s.removeAllRanges(); s.addRange(r); document.body.focus(); })()`
  });
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 1, key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 1, key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83 });
  await sleep(2500);

  const all = conns.flatMap(c => c.errors);
  console.log(all.length ? all.join('\n') : '未捕获到任何运行时异常');
} catch (e) {
  console.error('FAIL', e.message);
  process.exitCode = 1;
} finally {
  conns.forEach(c => c.close());
  chrome.kill();
  await new Promise(r => web.close(r));
  rmSync(profile, { recursive: true, force: true });
}
