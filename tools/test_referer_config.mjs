/**
 * 验证引擎级 Referer 开关：
 * 切换引擎上的 injectReferer，检查后台 DNR 动态规则是否正确同步。
 * （实际注入到目标站的效果由 test_referer.mjs 端到端验证）
 *
 * 用法：node tools/test_referer_config.mjs
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const EXT = resolve('C:/Users/Administrator/Desktop/ruccsf/右键搜');
const CHROME = 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe';
const CDP_PORT = 9337;
const profile = mkdtempSync(join(tmpdir(), 'rs-refcfg-'));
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
  });
  const browser = connect(version.webSocketDebuggerUrl); conns.push(browser); await browser.ready;
  const loaded = await browser.send('Extensions.loadUnpacked', { path: EXT.replace(/\\/g, '/') });
  const extId = loaded.result.id;

  const optTarget = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?chrome-extension://${extId}/options.html`, { method: 'PUT' })).json();
  await sleep(1000);
  const opt = connect(optTarget.webSocketDebuggerUrl); conns.push(opt); await opt.ready;

  const readRules = async () => {
    const r = await opt.send('Runtime.evaluate', {
      expression: `chrome.declarativeNetRequest.getDynamicRules().then(rs => JSON.stringify(rs.map(x => ({id:x.id, filter:x.condition.urlFilter, ref:x.action.requestHeaders[0].value}))))`,
      awaitPromise: true,
      returnByValue: true
    });
    return JSON.parse(r.result.result.value || '[]');
  };

  const setSettings = async (settings, expectedCount) => {
    await opt.send('Runtime.evaluate', {
      expression: `chrome.storage.local.set({rsSettings: ${JSON.stringify(settings)}})`
    });
    const expected = typeof expectedCount === 'number'
      ? expectedCount
      : settings.engines.filter(e => e.injectReferer && e.url).length;
    await waitFor(async () => (await readRules()).length === expected, 8000, '规则同步');
    await sleep(200);
    return readRules();
  };

  const engine = (overrides) => ({
    id: 'e', name: '测试引擎', url: 'https://example.com/search?q={q}', icon: 'E', ...overrides
  });
  const base = (engines, extra = {}) => ({
    engines,
    defaultEngineId: engines[0].id,
    openIn: 'newTab',
    showToast: false,
    ...extra
  });

  // 场景 1：开关打开 → 生成规则，Referer 自动取站点首页
  let rules = await setSettings(base([engine({ injectReferer: true })]));
  console.log('场景1 开启开关:', JSON.stringify(rules));
  if (rules.length !== 1 || rules[0].filter !== '||example.com/search' || rules[0].ref !== 'https://example.com/') {
    throw new Error('开启开关后规则不正确');
  }

  // 场景 2：开关关闭 → 规则移除
  rules = await setSettings(base([engine({ injectReferer: false })]));
  console.log('场景2 关闭开关:', JSON.stringify(rules));
  if (rules.length !== 0) throw new Error('关闭开关后规则未移除');

  // 场景 3：改引擎 URL → 规则自动跟随域名与路径
  rules = await setSettings(base([engine({ injectReferer: true, url: 'https://other.test/s?q={q}' })]));
  console.log('场景3 改URL:', JSON.stringify(rules));
  if (rules[0].filter !== '||other.test/s' || rules[0].ref !== 'https://other.test/') {
    throw new Error('改 URL 后规则未跟随');
  }

  // 场景 4：多引擎仅一个开启 → 只生成一条
  rules = await setSettings(base([
    engine({ id: 'a', injectReferer: false }),
    engine({ id: 'b', injectReferer: true, url: 'https://second.test/s?q={q}' })
  ]));
  console.log('场景4 多引擎:', JSON.stringify(rules));
  if (rules.length !== 1 || rules[0].filter !== '||second.test/s') throw new Error('多引擎规则不正确');

  // 场景 5：旧配置 refererRules 自动迁移为引擎开关
  rules = await setSettings(base([engine()], {
    refererRules: [{ id: 'r1', domain: 'example.com', pathPrefix: '/search', referer: 'https://legacy.test/', enabled: true }]
  }), 1);
  console.log('场景5 旧配置迁移:', JSON.stringify(rules));
  if (rules.length !== 1 || rules[0].filter !== '||example.com/search') throw new Error('旧配置迁移失败');

  // 场景 6：旧 hotkeys 数组迁移到各引擎的 hotkey 字段
  const legacy = base([
    { id: 'a', name: 'A', url: 'https://a.test/s?q={q}', icon: 'A' },
    { id: 'b', name: 'B', url: 'https://b.test/s?q={q}', icon: 'B' }
  ], {
    hotkeys: [{ combo: 'Alt+S', engineId: 'default' }, { combo: 'Alt+G', engineId: 'b' }]
  });
  await opt.send('Runtime.evaluate', {
    expression: `chrome.storage.local.set({rsSettings: ${JSON.stringify(legacy)}})`
  });
  await sleep(400);
  const migratedRes = await opt.send('Runtime.evaluate', {
    expression: `chrome.runtime.sendMessage({action:'getSettings'}).then(s => JSON.stringify(s.engines.map(e => ({id:e.id, hotkey:e.hotkey || ''}))))`,
    awaitPromise: true,
    returnByValue: true
  });
  const migrated = JSON.parse(migratedRes.result.result.value || '[]');
  console.log('场景6 hotkeys迁移:', JSON.stringify(migrated));
  const ea = migrated.find(e => e.id === 'a');
  const eb = migrated.find(e => e.id === 'b');
  if (!ea || ea.hotkey !== 'Alt+S' || !eb || eb.hotkey !== 'Alt+G') throw new Error('hotkeys 迁移失败');

  console.log('PASS 引擎级 Referer 开关 + hotkeys 迁移：全部正确');
} catch (e) {
  console.error('FAIL', e.message);
  process.exitCode = 1;
} finally {
  conns.forEach(c => c.close());
  chrome.kill();
  // Windows 下 Chrome 子进程可能仍占用 profile，重试删除避免误报
  for (let i = 0; i < 6; i++) {
    try { rmSync(profile, { recursive: true, force: true }); break; }
    catch (e) { if (i === 5) console.warn('临时目录清理失败（不影响测试结果）:', e.code); else await sleep(500); }
  }
}
