'use strict';

importScripts('shared.js');

/* ---------------- 配置读取 ---------------- */

async function rsGetSettings() {
  const data = await chrome.storage.local.get(RS_STORAGE_KEY);
  const saved = rsMigrateSettings(data[RS_STORAGE_KEY] || {});
  const engines = Array.isArray(saved.engines) ? saved.engines : RS_DEFAULT_SETTINGS.engines;
  return {
    ...RS_DEFAULT_SETTINGS,
    ...saved,
    engines,
    // 兼容尚未刷新的旧版内容脚本：它们仍从 hotkeys 数组读取快捷键
    hotkeys: engines
      .filter(e => e && e.hotkey && rsIsValidCombo(e.hotkey))
      .map(e => ({ combo: e.hotkey, engineId: e.id }))
  };
}

/* ---------------- Referer 动态规则同步 ---------------- */

async function rsSyncRefererRules() {
  try {
    const settings = await rsGetSettings();
    const rules = rsBuildDnrRules(settings.engines);
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: existing.map(r => r.id),
      addRules: rules
    });
  } catch (e) {
    console.warn('Referer 规则同步失败', e);
  }
}

function rsResolveEngine(settings, engineId) {
  const list = settings.engines || [];
  if (!engineId || engineId === 'default') {
    return list.find(e => e.id === settings.defaultEngineId) || list[0];
  }
  return list.find(e => e.id === engineId) || list[0];
}

/* ---------------- 搜索执行 ---------------- */

async function rsOpenResult(url, openIn) {
  if (openIn === 'currentTab') {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab) await chrome.tabs.update(tab.id, { url });
    else await chrome.tabs.create({ url, active: true });
  } else if (openIn === 'newWindow') {
    await chrome.windows.create({ url, focused: true });
  } else {
    await chrome.tabs.create({ url, active: true });
  }
}

async function rsDoSearch(query, engineId) {
  const text = String(query || '').trim();
  const settings = await rsGetSettings();
  const engine = rsResolveEngine(settings, engineId);
  if (!engine || !engine.url) return { ok: false, reason: 'no-engine' };

  // URL 不含 {q} / %s 时视为「直接打开链接」，不要求选中文字
  const direct = !rsUrlHasQuery(engine.url);
  if (!direct && !text) return { ok: false, reason: 'empty' };

  const url = rsBuildUrl(engine.url, text);
  await rsOpenResult(url, settings.openIn);
  return { ok: true, url, engine: engine.name, direct };
}

/* ---------------- 选中文字 / 页面提示 ---------------- */

async function rsGetSelection() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return '';
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const sel = window.getSelection();
        if (sel && sel.toString().trim()) return sel.toString().trim();
        const el = document.activeElement;
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') &&
            typeof el.selectionStart === 'number' && el.selectionEnd > el.selectionStart) {
          return el.value.slice(el.selectionStart, el.selectionEnd).trim();
        }
        return '';
      }
    });
    return res && res[0] && res[0].result ? String(res[0].result).trim() : '';
  } catch (e) {
    return '';
  }
}

async function rsToastOnActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (msg) => {
        const id = '__rs_toast__';
        let el = document.getElementById(id);
        if (!el) {
          el = document.createElement('div');
          el.id = id;
          el.style.cssText = 'position:fixed;left:50%;top:24px;transform:translateX(-50%);' +
            'z-index:2147483647;padding:10px 18px;border-radius:8px;' +
            'background:rgba(28,34,45,.94);color:#fff;max-width:80vw;' +
            'font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
            'box-shadow:0 6px 24px rgba(0,0,0,.25);pointer-events:none;transition:opacity .2s;';
          (document.body || document.documentElement).appendChild(el);
        }
        el.textContent = msg;
        el.style.opacity = '1';
        clearTimeout(el.__rsTimer);
        el.__rsTimer = setTimeout(() => { el.style.opacity = '0'; }, 2200);
      },
      args: [message]
    });
  } catch (e) {
    /* 在受限页面无法注入时静默失败 */
  }
}

/* ---------------- 网站图标抓取 ---------------- */

/** 把 ArrayBuffer 转 base64（service worker 内无 FileReader）。 */
function rsBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** 从 HTML 中解析 <link rel="icon">，返回绝对 URL 列表。 */
function rsExtractIconUrls(html, origin) {
  const out = [];
  const re = /<link\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const tag = m[0];
    if (!/\brel\s*=\s*["']?[^"'>]*icon/i.test(tag)) continue;
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (!href) continue;
    try {
      const url = new URL(href[1], origin).href;
      if (out.indexOf(url) === -1) out.push(url);
    } catch (e) { /* 忽略无效 URL */ }
  }
  return out;
}

/** 抓取单个图标 URL，成功返回 data URL。 */
async function rsFetchIconImage(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36' },
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) return null;
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  if (!/^image\//.test(type)) return null;
  const buf = await res.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > 2 * 1024 * 1024) return null;
  const mime = /^image\/(png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon)$/.test(type) ? type : 'image/png';
  return 'data:' + mime + ';base64,' + rsBufferToBase64(buf);
}

/** 按引擎 URL 抓取网站图标：先解析首页 link，再回退 /favicon.ico。 */
async function rsFetchFavicon(pageUrl) {
  let origin;
  try {
    const u = new URL(pageUrl);
    origin = u.origin;
  } catch (e) {
    return { ok: false, reason: 'invalid-url' };
  }

  const candidates = [];
  try {
    const res = await fetch(origin + '/', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36' },
      signal: AbortSignal.timeout(10000)
    });
    if (res.ok) {
      const html = await res.text();
      rsExtractIconUrls(html, origin).forEach(u => candidates.push(u));
    }
  } catch (e) { /* 首页抓取失败时直接尝试 favicon.ico */ }
  candidates.push(origin + '/favicon.ico');

  for (const url of candidates) {
    try {
      const dataUrl = await rsFetchIconImage(url);
      if (dataUrl) return { ok: true, dataUrl, source: url };
    } catch (e) { /* 尝试下一个候选 */ }
  }
  return { ok: false, reason: 'not-found' };
}

/* ---------------- 事件入口 ---------------- */

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[RS_STORAGE_KEY]) rsSyncRefererRules();
});

chrome.runtime.onInstalled.addListener(() => rsSyncRefererRules());
rsSyncRefererRules();

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'search-default') return;
  const settings = await rsGetSettings();
  const engine = rsResolveEngine(settings, 'default');
  if (!engine || !engine.url) {
    await rsToastOnActiveTab('未找到可用的搜索引擎，请到插件设置中配置');
    return;
  }
  const query = await rsGetSelection();
  if (rsUrlHasQuery(engine.url) && !query) {
    await rsToastOnActiveTab('请先在页面中选中要搜索的文字');
    return;
  }
  const result = await rsDoSearch(query, 'default');
  if (!result.ok) await rsToastOnActiveTab('未找到可用的搜索引擎，请到插件设置中配置');
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  switch (msg.action) {
    case 'search':
      rsDoSearch(msg.query, msg.engineId)
        .then(sendResponse)
        .catch(() => sendResponse({ ok: false }));
      return true;

    case 'getSelection':
      rsGetSelection()
        .then(query => sendResponse({ query }))
        .catch(() => sendResponse({ query: '' }));
      return true;

    case 'getSettings':
      rsGetSettings()
        .then(sendResponse)
        .catch(() => sendResponse(null));
      return true;

    case 'toast':
      rsToastOnActiveTab(msg.text)
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false }));
      return true;

    case 'fetchFavicon':
      rsFetchFavicon(msg.url)
        .then(sendResponse)
        .catch(() => sendResponse({ ok: false, reason: 'error' }));
      return true;

    default:
      return false;
  }
});
