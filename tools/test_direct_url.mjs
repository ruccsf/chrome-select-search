/**
 * 回归测试：URL 不含 {q} / %s 的引擎直接打开原链接。
 * 覆盖：
 *  1) rsBuildUrl / rsUrlHasQuery 单元断言（{q}、%s、无占位符不追加 ?q=）
 *  2) 页面内快捷键：无选区按 Alt+D 直接打开原 URL（不带 q 参数）
 *  3) 页面内快捷键：有选区按 Alt+S 仍正常搜索
 *  4) 后台 search 消息：无选区、direct 引擎返回 ok + direct:true 并打开链接
 *
 * 用法：node tools/test_direct_url.mjs
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';

const EXT = resolve('C:/Users/Administrator/Desktop/ruccsf/右键搜');
const CHROME = 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe';
const CDP_PORT = 9342;
const WEB_PORT = 8791;
const profile = mkdtempSync(join(tmpdir(), 'rs-direct-'));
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

async function listTargets() {
  return (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
}

const web = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><html><body><p id="t">测试文本</p></body></html>');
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
  }, 20000, 'Chrome CDP');
  const browser = connect(version.webSocketDebuggerUrl); conns.push(browser); await browser.ready;
  const loaded = await browser.send('Extensions.loadUnpacked', { path: EXT.replace(/\\/g, '/') });
  if (loaded.error) throw new Error('扩展加载失败: ' + loaded.error.message);
  const extId = loaded.result.id;
  console.log('扩展已加载:', extId);

  /* ---------- 1) 单元断言 ---------- */
  const optTarget = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?chrome-extension://${extId}/options.html`, { method: 'PUT' })).json();
  await sleep(1200);
  const opt = connect(optTarget.webSocketDebuggerUrl); conns.push(opt); await opt.ready;
  const evalOpt = async (expression) => {
    const r = await opt.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.result.exceptionDetails) throw new Error('页面求值异常: ' + JSON.stringify(r.result.exceptionDetails));
    return r.result.result.value;
  };

  const unit = JSON.parse(await evalOpt(`JSON.stringify({
    hasQ: rsUrlHasQuery('https://a.test/s?q={q}'),
    hasPct: rsUrlHasQuery('https://a.test/s?q=%s'),
    none: rsUrlHasQuery('https://a.test/page?x=1'),
    q: rsBuildUrl('https://a.test/s?q={q}', 'a b'),
    pct: rsBuildUrl('https://a.test/s?q=%s', 'a b'),
    plain: rsBuildUrl('https://a.test/page?x=1', 'ignored'),
    plainNoQuery: rsBuildUrl('https://a.test/page', 'ignored')
  })`));
  console.log('单元断言:', unit);
  if (unit.hasQ !== true || unit.hasPct !== true || unit.none !== false) throw new Error('rsUrlHasQuery 判定错误');
  if (unit.q !== 'https://a.test/s?q=a%20b') throw new Error('{q} 替换错误: ' + unit.q);
  if (unit.pct !== 'https://a.test/s?q=a%20b') throw new Error('%s 替换错误: ' + unit.pct);
  if (unit.plain !== 'https://a.test/page?x=1') throw new Error('无占位符不应追加参数: ' + unit.plain);
  if (unit.plainNoQuery !== 'https://a.test/page') throw new Error('无占位符不应追加参数: ' + unit.plainNoQuery);

  /* ---------- 写入测试配置 ---------- */
  const directUrl = `http://127.0.0.1:${WEB_PORT}/open/direct?from=ext`;
  const searchTpl = `http://127.0.0.1:${WEB_PORT}/search?q={q}`;
  await evalOpt(`chrome.storage.local.set({ rsSettings: {
    engines: [
      { id: 'direct', name: '直接打开', url: ${JSON.stringify(directUrl)}, icon: 'D', hotkey: 'Alt+D' },
      { id: 'search', name: '搜索', url: ${JSON.stringify(searchTpl)}, icon: 'S', hotkey: 'Alt+S' }
    ],
    defaultEngineId: 'direct', openIn: 'newTab', showToast: true
  } }).then(() => true)`);
  await sleep(400);

  /* ---------- 2) 无选区按 Alt+D 直接打开 ---------- */
  const pageTarget = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?http://127.0.0.1:${WEB_PORT}/page`, { method: 'PUT' })).json();
  await sleep(1500);
  const page = connect(pageTarget.webSocketDebuggerUrl); conns.push(page); await page.ready;
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await sleep(500);

  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 1, key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68, nativeVirtualKeyCode: 68 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 1, key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68, nativeVirtualKeyCode: 68 });

  const directTab = await waitFor(async () => {
    const list = await listTargets();
    return list.find((t) => t.type === 'page' && t.url === directUrl);
  }, 8000, '直接打开链接标签页');
  console.log('无选区 Alt+D 打开:', directTab.url);
  const strayQ = (await listTargets()).find((t) => t.url && t.url.includes('/open/direct') && t.url.includes('q='));
  if (strayQ) throw new Error('不应拼接搜索词参数: ' + strayQ.url);

  /* ---------- 3) 有选区按 Alt+S 仍正常搜索 ---------- */
  await page.send('Runtime.evaluate', {
    expression: `(() => {
      const p = document.getElementById('t');
      const r = document.createRange(); r.selectNodeContents(p);
      const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
      document.body.focus();
    })()`
  });
  await sleep(200);
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 1, key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 1, key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83 });

  const searchTab = await waitFor(async () => {
    const list = await listTargets();
    return list.find((t) => t.type === 'page' && t.url.startsWith(`http://127.0.0.1:${WEB_PORT}/search?q=`));
  }, 8000, '搜索标签页');
  const decoded = decodeURIComponent(searchTab.url.split('q=')[1] || '');
  console.log('有选区 Alt+S 搜索:', decoded);
  if (decoded !== '测试文本') throw new Error('搜索词不匹配: ' + decoded);

  /* ---------- 4) 后台 search 消息：direct 引擎 + 空查询 ---------- */
  const res = JSON.parse(await evalOpt(`chrome.runtime.sendMessage({ action: 'search', query: '', engineId: 'direct' }).then(r => JSON.stringify(r))`));
  console.log('后台 direct 搜索响应:', JSON.stringify(res));
  if (!res.ok || res.direct !== true || res.url !== directUrl) throw new Error('direct 引擎后台响应异常: ' + JSON.stringify(res));

  const res2 = JSON.parse(await evalOpt(`chrome.runtime.sendMessage({ action: 'search', query: '', engineId: 'search' }).then(r => JSON.stringify(r))`));
  console.log('后台 search 引擎空查询响应:', JSON.stringify(res2));
  if (res2.ok !== false || res2.reason !== 'empty') throw new Error('含 {q} 引擎空查询应返回 empty: ' + JSON.stringify(res2));

  console.log('PASS 无 {q} 引擎直接打开链接，{q} 引擎搜索行为不变');
} catch (e) {
  console.error('FAIL', e.message);
  process.exitCode = 1;
} finally {
  conns.forEach((c) => c.close());
  chrome.kill();
  await new Promise((r) => web.close(r));
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
