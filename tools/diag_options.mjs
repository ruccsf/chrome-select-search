import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const EXT = resolve('C:/Users/Administrator/Desktop/ruccsf/右键搜');
const CHROME = 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe';
const P = 9342;
const profile = mkdtempSync(join(tmpdir(), 'rs-diag-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${P}`, `--user-data-dir=${profile}`,
  '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'
], { stdio: 'ignore' });

function connect(url) {
  const ws = new WebSocket(url);
  const pending = new Map(); let seq = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') {
      console.log('PAGE EXCEPTION:', JSON.stringify(m.params.exceptionDetails.exception || m.params.exceptionDetails.text));
    }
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

try {
  let v;
  for (let i = 0; i < 40; i++) {
    try { v = await (await fetch(`http://127.0.0.1:${P}/json/version`)).json(); break; } catch { await sleep(250); }
  }
  const browser = connect(v.webSocketDebuggerUrl); await browser.ready;
  const loaded = await browser.send('Extensions.loadUnpacked', { path: EXT.replace(/\\/g, '/') });
  const extId = loaded.result.id;
  const t = await (await fetch(`http://127.0.0.1:${P}/json/new?chrome-extension://${extId}/options.html`, { method: 'PUT' })).json();
  await sleep(1500);
  const opt = connect(t.webSocketDebuggerUrl); await opt.ready;
  await opt.send('Runtime.enable');
  const ev = async (expression) => {
    const r = await opt.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return r.result.result.value;
  };
  console.log('engineList 子元素数:', await ev(`document.getElementById('engineList').children.length`));
  console.log('row 数:', await ev(`document.querySelectorAll('#engineList .row').length`));
  console.log('engine-hotkey 数:', await ev(`document.querySelectorAll('#engineList .engine-hotkey').length`));
  console.log('body 片段:', await ev(`document.getElementById('engineList').innerHTML.slice(0,300)`));
  opt.close(); browser.close();
} finally {
  chrome.kill();
  rmSync(profile, { recursive: true, force: true });
}
