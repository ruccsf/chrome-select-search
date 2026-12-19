'use strict';

/* 预设搜索引擎。URL 中的 {q} 会被替换为编码后的搜索词。 */
const RS_PRESETS = [
  { id: 'baidu',        name: '百度',          url: 'https://www.baidu.com/s?wd={q}',                  icon: '百', hotkey: 'Alt+S' },
  { id: 'google',       name: 'Google',        url: 'https://www.google.com/search?q={q}',            icon: 'G'  },
  { id: 'bing',         name: 'Bing',          url: 'https://www.bing.com/search?q={q}',              icon: 'b'  },
  { id: 'sogou',        name: '搜狗',          url: 'https://www.sogou.com/web?query={q}',            icon: '搜' },
  { id: 'so360',        name: '360搜索',       url: 'https://www.so.com/s?q={q}',                     icon: '360' },
  { id: 'zhihu',        name: '知乎',          url: 'https://www.zhihu.com/search?type=content&q={q}', icon: '知' },
  { id: 'taobao',       name: '淘宝',          url: 'https://s.taobao.com/search?q={q}',              icon: '淘' },
  { id: 'jd',           name: '京东',          url: 'https://search.jd.com/Search?keyword={q}',       icon: '京' },
  { id: 'github',       name: 'GitHub',        url: 'https://github.com/search?q={q}',               icon: 'GH' },
  { id: 'stackoverflow',name: 'Stack Overflow',url: 'https://stackoverflow.com/search?q={q}',        icon: 'SO' },
  { id: 'xueshu',       name: '百度学术',      url: 'https://xueshu.baidu.com/s?wd={q}',              icon: '学' },
  { id: 'bt1207',       name: 'BT1207',        url: 'https://bt1207gv.top/search?keyword={q}',        icon: 'BT', injectReferer: true }
];

const RS_DEFAULT_SETTINGS = {
  engines: RS_PRESETS.slice(0, 5),
  defaultEngineId: 'baidu',
  openIn: 'newTab',
  showToast: true
};

/** 兼容旧配置：hotkeys 迁移为引擎的 hotkey 字段，refererRules 迁移为 injectReferer 开关。 */
function rsMigrateSettings(saved) {
  const data = { ...(saved || {}) };
  if (!Array.isArray(data.engines)) {
    delete data.hotkeys;
    delete data.refererRules;
    return data;
  }

  const rules = Array.isArray(data.refererRules) ? data.refererRules : [];
  if (rules.length) {
    data.engines = data.engines.map(engine => {
      if (!engine || !engine.url || engine.injectReferer) return engine;
      const hit = rules.find(r => r && r.enabled !== false && r.domain &&
        engine.url.toLowerCase().indexOf(String(r.domain).toLowerCase()) !== -1);
      return hit ? { ...engine, injectReferer: true } : engine;
    });
  }

  const hotkeys = Array.isArray(data.hotkeys) ? data.hotkeys : [];
  if (hotkeys.length) {
    data.engines = data.engines.map(engine => {
      if (!engine || engine.hotkey) return engine;
      const hit = hotkeys.find(h => h && h.combo && rsIsValidCombo(h.combo) &&
        (h.engineId === engine.id || (h.engineId === 'default' && engine.id === data.defaultEngineId)));
      return hit ? { ...engine, hotkey: hit.combo } : engine;
    });
  }

  delete data.hotkeys;
  delete data.refererRules;
  return data;
}

/** 从引擎 URL 推导 DNR 匹配条件与 Referer 值：Referer 固定为该站首页。 */
function rsEngineRefererInfo(engine) {
  if (!engine || !engine.url || !engine.injectReferer) return null;
  try {
    const u = new URL(engine.url);
    let path = u.pathname || '/';
    const brace = path.search(/[{%]/);
    if (brace !== -1) path = path.slice(0, brace) || '/';
    if (path.length > 1) path = path.replace(/\/+$/, '');
    return {
      filter: '||' + u.host + path,
      referer: u.protocol + '//' + u.host + '/'
    };
  } catch (e) {
    return null;
  }
}

/** 由引擎列表生成 DNR 动态规则，仅覆盖打开 Referer 开关的引擎。 */
function rsBuildDnrRules(engines) {
  return (engines || [])
    .map((engine, index) => {
      const info = rsEngineRefererInfo(engine);
      if (!info) return null;
      return {
        id: index + 1,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'Referer', operation: 'set', value: info.referer }
          ]
        },
        condition: {
          urlFilter: info.filter,
          resourceTypes: ['main_frame']
        }
      };
    })
    .filter(Boolean);
}

const RS_STORAGE_KEY = 'rsSettings';

/** 把模板与搜索词拼成最终 URL。兼容 {q} 与 %s 两种占位符。 */
function rsBuildUrl(template, query) {
  const q = encodeURIComponent(query);
  if (template.indexOf('{q}') !== -1) return template.replace(/\{q\}/g, q);
  if (template.indexOf('%s') !== -1) return template.replace(/%s/g, q);
  const sep = template.indexOf('?') === -1 ? '?' : '&';
  return template + sep + 'q=' + q;
}

/** 根据键盘事件生成规范化的组合键字符串，例如 Ctrl+Shift+Y。 */
function rsComboFromEvent(e) {
  const parts = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Meta');

  let key = '';
  const code = e.code || '';
  const letter = /^Key([A-Z])$/.exec(code);
  const digit = /^Digit([0-9])$/.exec(code);

  if (letter) key = letter[1];
  else if (digit) key = digit[1];
  else if (e.key && e.key.length === 1) key = e.key.toUpperCase();
  else key = e.key || '';

  if (!key) return '';
  parts.push(key);
  return parts.join('+');
}

/** 判断当前事件按下的本身就是修饰键（此时不应结算录制）。 */
function rsIsModifierKey(event) {
  const key = event.key || '';
  const code = event.code || '';
  if (['Control', 'Alt', 'Shift', 'Meta', 'AltGr', 'OS', 'CapsLock'].indexOf(key) !== -1) return true;
  return /^(Control|Alt|Shift|Meta)(Left|Right)$/.test(code);
}

/** 页面内快捷键至少需要一个修饰键 + 一个真实主键，避免误吞普通按键。 */
function rsIsValidCombo(combo) {
  if (!combo) return false;
  const parts = combo.split('+');
  if (parts.length < 2) return false;
  if (!/^(Ctrl|Alt|Shift|Meta)$/.test(parts[0])) return false;
  const mainKey = parts[parts.length - 1];
  return !/^(Ctrl|Alt|Shift|Meta|Control|AltGr|OS|CapsLock)$/.test(mainKey);
}
