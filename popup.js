'use strict';

const queryEl = document.getElementById('query');
const enginesEl = document.getElementById('engines');
const hintEl = document.getElementById('hint');
const settingsBtn = document.getElementById('settingsBtn');

let settings = null;

function showHint(text) {
  hintEl.textContent = text;
  clearTimeout(showHint._timer);
  showHint._timer = setTimeout(() => { hintEl.textContent = ''; }, 2600);
}

function renderEngines() {
  enginesEl.textContent = '';
  const engines = (settings && settings.engines) || [];

  engines.forEach(engine => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'engine-btn';
    btn.dataset.id = engine.id;

    const icon = document.createElement('span');
    icon.className = 'engine-icon';
    if (typeof engine.icon === 'string' && /^data:image\//.test(engine.icon)) {
      const img = document.createElement('img');
      img.src = engine.icon;
      img.alt = '';
      icon.appendChild(img);
    } else {
      icon.textContent = engine.icon || (engine.name || '?').slice(0, 2);
    }

    const name = document.createElement('span');
    name.className = 'engine-name';
    name.textContent = engine.name || '未命名引擎';

    btn.appendChild(icon);
    btn.appendChild(name);
    enginesEl.appendChild(btn);
  });

  if (!engines.length) {
    const empty = document.createElement('div');
    empty.className = 'hint';
    empty.textContent = '尚未配置引擎，请点击右下角“设置”添加。';
    enginesEl.appendChild(empty);
  }
}

function renderHotkeyHint() {
  const engines = (settings && settings.engines) || [];
  const hit = engines.find(e => e && e.hotkey);
  hintEl.textContent = hit ? ('快捷键：' + hit.hotkey) : '';
}

enginesEl.addEventListener('click', async (event) => {
  const btn = event.target.closest('.engine-btn');
  if (!btn) return;

  const engine = ((settings && settings.engines) || []).find(e => e.id === btn.dataset.id);
  const needsQuery = !engine || rsUrlHasQuery(engine.url);
  const query = queryEl.value.trim();
  if (needsQuery && !query) {
    showHint('请先选中文字或输入内容');
    queryEl.focus();
    return;
  }

  try {
    const result = await chrome.runtime.sendMessage({
      action: 'search',
      query,
      engineId: btn.dataset.id
    });
    if (result && result.ok) window.close();
    else showHint('搜索失败，请检查引擎配置');
  } catch (e) {
    showHint('搜索失败');
  }
});

settingsBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());

(async function init() {
  try {
    settings = await chrome.runtime.sendMessage({ action: 'getSettings' });
    const selection = await chrome.runtime.sendMessage({ action: 'getSelection' });
    if (selection && selection.query) queryEl.value = selection.query;
    renderEngines();
    renderHotkeyHint();
  } catch (e) {
    renderEngines();
    showHint('配置读取失败');
  }
})();
