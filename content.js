'use strict';

let rsSettings = null;

async function rsRefreshSettings() {
  try {
    rsSettings = await chrome.runtime.sendMessage({ action: 'getSettings' });
  } catch (e) {
    rsSettings = null;
  }
}

function rsShowToast(text) {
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
  el.textContent = text;
  el.style.opacity = '1';
  clearTimeout(el.__rsTimer);
  el.__rsTimer = setTimeout(() => { el.style.opacity = '0'; }, 2200);
}

function rsGetSelectedText() {
  const sel = window.getSelection ? window.getSelection().toString().trim() : '';
  if (sel) return sel;

  const el = document.activeElement;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') &&
      typeof el.selectionStart === 'number' && el.selectionEnd > el.selectionStart) {
    return el.value.slice(el.selectionStart, el.selectionEnd).trim();
  }
  return '';
}

/* 捕获阶段监听，优先于页面自身的键盘处理逻辑。 */
document.addEventListener('keydown', (event) => {
  if (event.repeat || !rsSettings || rsIsModifierKey(event)) return;

  const combo = rsComboFromEvent(event);
  if (!combo) return;

  const engines = rsSettings.engines || [];
  const hit = engines.find(e => e && e.hotkey === combo);
  if (!hit) return;

  const query = rsGetSelectedText();
  event.preventDefault();
  event.stopPropagation();

  // URL 不含 {q} / %s 的引擎是「直接打开链接」，无选区也可触发
  const direct = !rsUrlHasQuery(hit.url);
  if (!direct && !query) {
    if (rsSettings.showToast !== false) rsShowToast('请先在页面中选中要搜索的文字');
    return;
  }

  chrome.runtime.sendMessage(
    { action: 'search', query, engineId: hit.id },
    (response) => {
      if (rsSettings.showToast !== false && response && response.ok) {
        if (response.direct) {
          rsShowToast('已打开「' + response.engine + '」');
        } else {
          const preview = query.length > 24 ? query.slice(0, 24) + '…' : query;
          rsShowToast('已用「' + response.engine + '」搜索：' + preview);
        }
      }
    }
  );
}, true);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[RS_STORAGE_KEY]) rsRefreshSettings();
});

rsRefreshSettings();
