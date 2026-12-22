'use strict';

const $ = (id) => document.getElementById(id);
const clone = (obj) => JSON.parse(JSON.stringify(obj));
const uid = () => 'e_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);

let draft = null;
let expandedIndex = -1;
let recordingEngineIndex = -1;
let activeRecordHandler = null;

/* ---------------- 通用 UI ---------------- */

function setStatus(text, kind) {
  const el = $('status');
  el.textContent = text;
  el.className = 'status' + (kind ? ' ' + kind : '');
}
function markDirty() { setStatus('有未保存的更改', 'error'); }

function makeButton(text, op, index, extraClass) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = text;
  btn.dataset.op = op;
  if (typeof index === 'number') btn.dataset.index = String(index);
  if (extraClass) btn.className = extraClass;
  return btn;
}
function makeInput(className, value) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = className;
  input.value = value == null ? '' : value;
  return input;
}

/* ---------------- 渲染 ---------------- */

function iconNode(engine) {
  const el = document.createElement('div');
  el.className = 'icon';
  if (typeof engine.icon === 'string' && /^data:image\//.test(engine.icon)) {
    const img = document.createElement('img');
    img.src = engine.icon;
    img.alt = '';
    el.appendChild(img);
  } else {
    el.textContent = engine.icon || (engine.name || '?').slice(0, 2);
  }
  return el;
}

function field(labelText, control, hintText) {
  const row = document.createElement('div');
  row.className = 'field';
  const label = document.createElement('label');
  label.textContent = labelText;
  const grow = document.createElement('div');
  grow.className = 'grow';
  grow.appendChild(control);
  if (hintText) {
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = hintText;
    grow.appendChild(hint);
  }
  row.appendChild(label);
  row.appendChild(grow);
  return row;
}

function renderEngines() {
  const list = $('engineList');
  list.textContent = '';

  draft.engines.forEach((engine, index) => {
    const row = document.createElement('div');
    row.className = 'row' + (expandedIndex === index ? ' open' : '');
    row.dataset.index = String(index);

    // 摘要行（点击展开）
    const head = document.createElement('div');
    head.className = 'row-head';
    head.tabIndex = 0;
    head.dataset.op = 'engine-edit';
    head.dataset.index = String(index);
    head.appendChild(iconNode(engine));

    const meta = document.createElement('div');
    meta.className = 'meta';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = engine.name || '未命名引擎';
    if (draft.defaultEngineId === engine.id) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = '默认';
      name.appendChild(badge);
    }
    const url = document.createElement('div');
    url.className = 'url';
    url.textContent = engine.url || '';
    meta.appendChild(name);
    meta.appendChild(url);
    head.appendChild(meta);

    const chip = document.createElement('span');
    chip.className = 'chip' + (engine.hotkey ? '' : ' empty');
    chip.textContent = engine.hotkey || '未设置';
    head.appendChild(chip);

    if (engine.injectReferer === true) {
      const ref = document.createElement('span');
      ref.className = 'ref-dot';
      ref.textContent = '● Referer';
      head.appendChild(ref);
    }

    const chev = document.createElement('span');
    chev.className = 'chev';
    chev.textContent = '▶';
    head.appendChild(chev);
    row.appendChild(head);

    // 展开详情
    const detail = document.createElement('div');
    detail.className = 'detail';
    const inner = document.createElement('div');
    inner.className = 'detail-inner';
    const pad = document.createElement('div');
    pad.className = 'detail-pad';

    // 图标 + 名称 + 刷新图标
    const iconField = document.createElement('div');
    iconField.className = 'field';
    const iconLabel = document.createElement('label');
    iconLabel.textContent = '图标';
    const iconGrow = document.createElement('div');
    iconGrow.className = 'grow';
    const iconInput = makeInput('f-icon', typeof engine.icon === 'string' && /^data:image\//.test(engine.icon)
      ? (engine.iconText || (engine.name || '?').slice(0, 2)) : engine.icon);
    iconInput.title = '文字图标，或 data:image 开头的图片';
    const refreshBtn = makeButton('刷新图标', 'engine-favicon', index);
    refreshBtn.title = '从该引擎站点自动抓取网站图标';
    iconGrow.appendChild(iconInput);
    iconGrow.appendChild(refreshBtn);
    iconField.appendChild(iconLabel);
    iconField.appendChild(iconGrow);
    pad.appendChild(iconField);

    const nameInput = makeInput('f-name', engine.name);
    pad.appendChild(field('名称', nameInput));

    const urlInput = makeInput('f-url', engine.url);
    pad.appendChild(field('搜索 URL', urlInput));

    const hkBtn = makeButton(
      recordingEngineIndex === index ? '请按键…' : (engine.hotkey || '点击录制'),
      'engine-hotkey', index,
      'rec engine-hotkey' + (recordingEngineIndex === index ? ' on' : '')
    );
    hkBtn.title = '点击后按下组合键，设置该引擎的页面内快捷键；按 Esc 清除';
    const hkHint = document.createElement('span');
    hkHint.className = 'hint';
    hkHint.textContent = '　点击后直接按键，Esc 清除';
    const hkGrow = document.createElement('div');
    hkGrow.className = 'grow';
    hkGrow.appendChild(hkBtn);
    hkGrow.appendChild(hkHint);
    const hkField = document.createElement('div');
    hkField.className = 'field';
    const hkLabel = document.createElement('label');
    hkLabel.textContent = '快捷键';
    hkField.appendChild(hkLabel);
    hkField.appendChild(hkGrow);
    pad.appendChild(hkField);

    const refCheck = document.createElement('input');
    refCheck.type = 'checkbox';
    refCheck.className = 'ref-toggle-input';
    refCheck.checked = engine.injectReferer === true;
    refCheck.dataset.index = String(index);
    const refLabel = document.createElement('label');
    refLabel.className = 'toggle';
    refLabel.appendChild(refCheck);
    refLabel.appendChild(document.createTextNode(' 为该引擎注入站内 Referer（自动取站点首页）'));
    pad.appendChild(field('Referer', refLabel));

    const ops = document.createElement('div');
    ops.className = 'detail-ops';
    ops.appendChild(makeButton('完成', 'engine-save', index, 'primary'));
    ops.appendChild(makeButton(engine.id === draft.defaultEngineId ? '✓ 默认' : '设为默认', 'engine-default', index));
    ops.appendChild(makeButton('↑ 上移', 'engine-up', index));
    ops.appendChild(makeButton('↓ 下移', 'engine-down', index));
    ops.appendChild(makeButton('删除', 'engine-del', index, 'danger'));
    pad.appendChild(ops);

    inner.appendChild(pad);
    detail.appendChild(inner);
    row.appendChild(detail);
    list.appendChild(row);
  });

  // 常规行
  const row = document.createElement('div');
  row.className = 'row general-row' + (expandedIndex === 'general' ? ' open' : '');
  row.dataset.index = 'general';
  const head = document.createElement('div');
  head.className = 'row-head';
  head.tabIndex = 0;
  head.dataset.op = 'general-edit';
  const gear = document.createElement('div');
  gear.className = 'icon gear';
  gear.textContent = '⚙';
  head.appendChild(gear);
  const meta = document.createElement('div');
  meta.className = 'meta';
  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = '常规设置';
  const url = document.createElement('div');
  url.className = 'url';
  url.textContent = '默认引擎 · 打开方式 · 操作提示 · 浏览器全局快捷键';
  meta.appendChild(name);
  meta.appendChild(url);
  head.appendChild(meta);
  const chev = document.createElement('span');
  chev.className = 'chev';
  chev.textContent = '▶';
  head.appendChild(chev);
  row.appendChild(head);

  const detail = document.createElement('div');
  detail.className = 'detail';
  const inner = document.createElement('div');
  inner.className = 'detail-inner';
  const pad = document.createElement('div');
  pad.className = 'detail-pad';
  pad.style.paddingLeft = '14px';

  const defaultSelect = document.createElement('select');
  defaultSelect.id = 'defaultEngine';
  fillEngineSelect(defaultSelect, false);
  defaultSelect.value = draft.defaultEngineId;
  pad.appendChild(field('默认引擎', defaultSelect));

  const openIn = document.createElement('select');
  openIn.id = 'openIn';
  [['newTab', '新标签页'], ['currentTab', '当前标签页'], ['newWindow', '新窗口']].forEach(([v, t]) => {
    const o = document.createElement('option');
    o.value = v; o.textContent = t;
    openIn.appendChild(o);
  });
  openIn.value = draft.openIn || 'newTab';
  pad.appendChild(field('打开方式', openIn));

  const toastCheck = document.createElement('input');
  toastCheck.type = 'checkbox';
  toastCheck.id = 'showToast';
  toastCheck.checked = draft.showToast !== false;
  const toastLabel = document.createElement('label');
  toastLabel.className = 'toggle';
  toastLabel.appendChild(toastCheck);
  toastLabel.appendChild(document.createTextNode(' 搜索后显示页面提示'));
  pad.appendChild(field('操作提示', toastLabel));

  const shortcutBtn = makeButton('打开 Chrome 快捷键页', 'open-shortcuts');
  shortcutBtn.id = 'openShortcutsBtn';
  pad.appendChild(field('全局快捷键', shortcutBtn, '　浏览器级 Ctrl+Shift+Y 由 Chrome 管理，固定使用默认引擎'));

  inner.appendChild(pad);
  detail.appendChild(inner);
  row.appendChild(detail);
  list.appendChild(row);
}

function fillEngineSelect(select, includeDefault) {
  select.textContent = '';
  if (includeDefault) {
    const opt = document.createElement('option');
    opt.value = 'default';
    opt.textContent = '默认引擎';
    select.appendChild(opt);
  }
  draft.engines.forEach(engine => {
    const opt = document.createElement('option');
    opt.value = engine.id;
    opt.textContent = engine.name || '未命名引擎';
    select.appendChild(opt);
  });
}

function renderAll() { renderEngines(); }

/* ---------------- 快捷键录制 ---------------- */

function startRecording(index) {
  if (recordingEngineIndex >= 0 && activeRecordHandler) {
    document.removeEventListener('keydown', activeRecordHandler, true);
  }
  recordingEngineIndex = index;
  renderEngines();

  activeRecordHandler = (event) => {
    event.preventDefault();
    event.stopPropagation();
    // 单独按下 Ctrl / Shift / Alt / Meta 只是组合键的前缀，继续等待真实主键
    if (rsIsModifierKey(event)) return;

    document.removeEventListener('keydown', activeRecordHandler, true);
    const targetIndex = recordingEngineIndex;
    recordingEngineIndex = -1;
    activeRecordHandler = null;

    if (event.key === 'Escape' || event.key === 'Esc') {
      // Esc 清除该引擎已设置的快捷键（空快捷键即不绑定）
      const had = draft.engines[targetIndex].hotkey;
      draft.engines[targetIndex].hotkey = '';
      if (had) markDirty();
      setStatus(had ? '已清除快捷键，点击“保存设置”后生效' : '已退出录制', 'ok');
      renderEngines();
      return;
    }
    const combo = rsComboFromEvent(event);
    if (combo && rsIsValidCombo(combo)) {
      const dup = draft.engines.find((e, i) => i !== targetIndex && e.hotkey === combo);
      if (dup) setStatus('快捷键已被「' + (dup.name || '未命名引擎') + '」占用', 'error');
      else {
        draft.engines[targetIndex].hotkey = combo;
        markDirty();
        setStatus('已设置为 ' + combo);
      }
    } else {
      setStatus('组合键需包含 Ctrl / Alt / Shift / Meta 及一个普通键', 'error');
    }
    renderEngines();
  };
  document.addEventListener('keydown', activeRecordHandler, true);
}

/* ---------------- favicon 抓取 ---------------- */

async function refreshFavicon(index) {
  const engine = draft.engines[index];
  if (!engine || !engine.url) return;
  const btn = document.querySelector('.row[data-index="' + index + '"] [data-op="engine-favicon"]');
  if (btn) { btn.textContent = '抓取中…'; btn.disabled = true; }
  try {
    const res = await chrome.runtime.sendMessage({ action: 'fetchFavicon', url: engine.url });
    if (res && res.ok && res.dataUrl) {
      engine.iconText = typeof engine.icon === 'string' && !/^data:image\//.test(engine.icon)
        ? engine.icon : (engine.iconText || (engine.name || '?').slice(0, 2));
      engine.icon = res.dataUrl;
      markDirty();
      setStatus('已更新「' + (engine.name || '引擎') + '」的图标', 'ok');
    } else {
      setStatus('未能获取该站点图标，已保留原图标', 'error');
    }
  } catch (e) {
    setStatus('图标抓取失败：' + e.message, 'error');
  }
  renderEngines();
}

/* ---------------- 行操作 ---------------- */

$('engineList').addEventListener('click', (event) => {
  const btn = event.target.closest('[data-op]');
  if (!btn) return;
  const op = btn.dataset.op;

  if (op === 'open-shortcuts') {
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
    return;
  }

  const index = Number(btn.dataset.index);

  if (op === 'general-edit') {
    expandedIndex = expandedIndex === 'general' ? -1 : 'general';
    renderEngines();
    return;
  }

  const engine = draft.engines[index];
  if (!engine && op !== 'engine-edit') return;

  switch (op) {
    case 'engine-edit':
      // 若点在展开区内部控件上，不应收起
      if (event.target.closest('.detail')) return;
      expandedIndex = expandedIndex === index ? -1 : index;
      renderEngines();
      break;

    case 'engine-save': {
      const row = btn.closest('.row');
      const name = row.querySelector('.f-name').value.trim();
      const url = row.querySelector('.f-url').value.trim();
      if (!name || !url) { setStatus('名称和 URL 不能为空', 'error'); return; }
      const iconText = row.querySelector('.f-icon').value.trim();
      engine.name = name;
      engine.url = url;
      // 若当前是 data 图标，文字输入作为文字图标记录；否则直接作为 icon
      if (/^data:image\//.test(engine.icon)) engine.iconText = iconText || name.slice(0, 2);
      else engine.icon = iconText || name.slice(0, 2);
      expandedIndex = -1;
      markDirty();
      renderAll();
      break;
    }

    case 'engine-hotkey':
      startRecording(index);
      break;

    case 'engine-favicon':
      refreshFavicon(index);
      break;

    case 'engine-default':
      draft.defaultEngineId = engine.id;
      markDirty();
      renderAll();
      break;

    case 'engine-up':
      if (index > 0) {
        [draft.engines[index - 1], draft.engines[index]] = [draft.engines[index], draft.engines[index - 1]];
        markDirty(); renderAll();
      }
      break;

    case 'engine-down':
      if (index < draft.engines.length - 1) {
        [draft.engines[index + 1], draft.engines[index]] = [draft.engines[index], draft.engines[index + 1]];
        markDirty(); renderAll();
      }
      break;

    case 'engine-del': {
      if (draft.engines.length <= 1) { setStatus('至少需要保留一个搜索引擎', 'error'); return; }
      if (!window.confirm('确定删除「' + (engine.name || '未命名引擎') + '」？')) return;
      const removedId = engine.id;
      draft.engines.splice(index, 1);
      if (draft.defaultEngineId === removedId) draft.defaultEngineId = draft.engines[0].id;
      expandedIndex = -1;
      markDirty(); renderAll();
      break;
    }
  }
});

$('engineList').addEventListener('change', (event) => {
  const el = event.target;
  if (el.classList && el.classList.contains('ref-toggle-input')) {
    const index = Number(el.dataset.index);
    const engine = draft.engines[index];
    if (!engine) return;
    engine.injectReferer = el.checked;
    markDirty();
    renderEngines();
    return;
  }
  if (el.id === 'defaultEngine') { draft.defaultEngineId = el.value; markDirty(); renderEngines(); return; }
  if (el.id === 'openIn') { draft.openIn = el.value; markDirty(); return; }
  if (el.id === 'showToast') { draft.showToast = el.checked; markDirty(); return; }
});

$('addEngineBtn').addEventListener('click', () => {
  draft.engines.push({ id: uid(), name: '新引擎', url: 'https://example.com/search?q={q}', icon: '*' });
  expandedIndex = draft.engines.length - 1;
  markDirty();
  renderEngines();
});

/* ---------------- 预设弹窗 ---------------- */

function renderPresets() {
  const grid = $('presetList');
  grid.textContent = '';
  RS_PRESETS.forEach(preset => {
    const btn = document.createElement('button');
    btn.type = 'button';
    const icon = document.createElement('span');
    icon.className = 'p-icon';
    icon.textContent = preset.icon;
    const label = document.createElement('span');
    label.textContent = preset.name;
    btn.appendChild(icon);
    btn.appendChild(label);
    btn.addEventListener('click', () => {
      if (draft.engines.some(e => e.id === preset.id)) {
        setStatus('「' + preset.name + '」已在列表中', 'error');
        return;
      }
      const incoming = clone(preset);
      if (incoming.hotkey && draft.engines.some(e => e.hotkey === incoming.hotkey)) incoming.hotkey = '';
      draft.engines.push(incoming);
      markDirty();
      renderAll();
      $('presetModal').hidden = true;
    });
    grid.appendChild(btn);
  });
}
$('presetBtn').addEventListener('click', () => { renderPresets(); $('presetModal').hidden = false; });
$('closeModalBtn').addEventListener('click', () => { $('presetModal').hidden = true; });
$('presetModal').addEventListener('click', (event) => { if (event.target === $('presetModal')) $('presetModal').hidden = true; });

/* ---------------- 保存 / 导入 / 导出 ---------------- */

function validate() {
  const combos = new Set();
  if (!draft.engines.some(e => e.id === draft.defaultEngineId)) return '默认引擎不存在';
  for (const e of draft.engines) {
    if (!e.name || !e.url) return '引擎的名称或 URL 不能为空';
    if (e.hotkey) {
      if (!rsIsValidCombo(e.hotkey)) return '快捷键格式无效：' + e.hotkey;
      if (combos.has(e.hotkey)) return '快捷键重复：' + e.hotkey;
      combos.add(e.hotkey);
    }
  }
  return null;
}

$('saveBtn').addEventListener('click', async () => {
  const error = validate();
  if (error) { setStatus(error, 'error'); return; }
  try {
    await chrome.storage.local.set({ [RS_STORAGE_KEY]: draft });
    setStatus('设置已保存并生效', 'ok');
  } catch (e) { setStatus('保存失败：' + e.message, 'error'); }
});

$('exportBtn').addEventListener('click', () => {
  const clean = clone(draft);
  // 导出时剔除 base64 图标（体积大），仅保留文字图标
  clean.engines = clean.engines.map(e => {
    if (/^data:image\//.test(e.icon)) e.icon = e.iconText || (e.name || '?').slice(0, 2);
    delete e.iconText;
    return e;
  });
  const blob = new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'xuanzhong-jisou-config.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus('配置已导出', 'ok');
});

$('importBtn').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!Array.isArray(parsed.engines) || !parsed.engines.length) throw new Error('配置格式不正确');
    const migrated = rsMigrateSettings(parsed);
    draft = { ...clone(RS_DEFAULT_SETTINGS), ...migrated, engines: migrated.engines };
    expandedIndex = -1;
    renderAll();
    markDirty();
    setStatus('配置已导入，请点击“保存设置”生效', 'ok');
  } catch (e) { setStatus('导入失败：' + e.message, 'error'); }
  event.target.value = '';
});

$('resetBtn').addEventListener('click', () => {
  if (!window.confirm('确定恢复为默认配置？')) return;
  draft = clone(RS_DEFAULT_SETTINGS);
  expandedIndex = -1;
  markDirty();
  renderAll();
});

/* ---------------- 初始化 ---------------- */

(async function init() {
  try {
    const data = await chrome.storage.local.get(RS_STORAGE_KEY);
    const saved = rsMigrateSettings(data[RS_STORAGE_KEY] || {});
    draft = {
      ...clone(RS_DEFAULT_SETTINGS),
      ...saved,
      engines: Array.isArray(saved.engines) ? saved.engines : clone(RS_DEFAULT_SETTINGS.engines)
    };
    renderAll();
  } catch (e) {
    draft = clone(RS_DEFAULT_SETTINGS);
    renderAll();
    setStatus('配置读取失败，已载入默认值', 'error');
  }
})();
