'use strict';
// Edge control via Chrome DevTools Protocol.
// Two targets: desktop Edge (debug port 9222, dedicated automation profile)
// and mobile Edge on the phone (port 9223 via `adb forward`).
const { spawn, execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const DESKTOP_PORT = 9222;
const MOBILE_PORT = 9223;
const PROFILE_DIR = path.join(os.homedir(), 'AppData', 'Local', 'vivaldi-ai-panel', 'edge-mcp-profile');
const EDGE_CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const ADB_CANDIDATES = [
  path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
];
let launchPromise = null;

function httpJson(method, url) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, timeout: 4000 }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve(d); } });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end();
  });
}

async function isUp(port) {
  try { await httpJson('GET', `http://127.0.0.1:${port}/json/version`); return true; } catch (e) { return false; }
}

async function ensureDesktop() {
  if (await isUp(DESKTOP_PORT)) return true;
  if (launchPromise) return launchPromise;
  launchPromise = (async () => {
    const exe = EDGE_CANDIDATES.find(p => fs.existsSync(p));
    if (!exe) throw new Error('Edge not found on this machine.');
    fs.mkdirSync(PROFILE_DIR, { recursive: true });
    spawn(exe, [
      `--remote-debugging-port=${DESKTOP_PORT}`,
      `--user-data-dir=${PROFILE_DIR}`,
      '--no-first-run',
      '--no-default-browser-check',
    ], { detached: true, stdio: 'ignore' }).unref();
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 500));
      if (await isUp(DESKTOP_PORT)) return true;
    }
    throw new Error('Edge did not expose its debug port.');
  })().finally(() => { launchPromise = null; });
  return launchPromise;
}

function adb() {
  const exe = ADB_CANDIDATES.find(p => fs.existsSync(p));
  if (!exe) throw new Error('adb not found.');
  return exe;
}

async function ensureMobile() {
  if (await isUp(MOBILE_PORT)) return true;
  const exe = adb();
  const devs = execFileSync(exe, ['devices'], { encoding: 'utf8', timeout: 8000 });
  const lines = devs.split('\n').filter(l => /\tdevice$/.test(l.trim()));
  if (!lines.length) throw new Error('No phone connected — enable USB debugging and plug in, or pair wireless debugging (adb connect).');
  // find the devtools socket the phone's browser exposes
  const unix = execFileSync(exe, ['shell', 'cat', '/proc/net/unix'], { encoding: 'utf8', timeout: 8000 });
  const m = unix.match(/@\s*(edge|chrome)_devtools_remote\S*/) || unix.match(/(edge|chrome)_devtools_remote/);
  if (!m) throw new Error('No debuggable browser found on the phone — open Edge (or Chrome) on the phone first.');
  const socket = m[0].replace(/^@/, '');
  execFileSync(exe, ['forward', `tcp:${MOBILE_PORT}`, `localabstract:${socket}`], { encoding: 'utf8', timeout: 8000 });
  for (let i = 0; i < 10; i++) {
    await new Promise(r => setTimeout(r, 400));
    if (await isUp(MOBILE_PORT)) return true;
  }
  throw new Error('adb forward established but no DevTools endpoint appeared.');
}

function makeClient(port, ensure) {
  async function listTargets() {
    const targets = await httpJson('GET', `http://127.0.0.1:${port}/json/list`);
    return (targets || []).filter(t => t.type === 'page');
  }

  function cdpSend(wsUrl, method, params) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => { try { ws.close(); } catch {} ; reject(new Error('CDP timeout')); }, 8000);
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params: params || {} }));
      ws.onmessage = ev => {
        const msg = JSON.parse(ev.data);
        if (msg.id === 1) {
          clearTimeout(timer);
          try { ws.close(); } catch {}
          msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
        }
      };
      ws.onerror = () => { clearTimeout(timer); reject(new Error('CDP socket error')); };
    });
  }

  async function activeTarget() {
    const pages = await listTargets();
    if (!pages.length) throw new Error('No open tabs.');
    return pages[0];
  }

  return {
    async listTabs() {
      await ensure();
      const pages = await listTargets();
      return pages.map(t => ({ id: t.id, title: t.title, url: t.url }));
    },
    async openTab(url) {
      await ensure();
      const t = await httpJson('PUT', `http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`);
      return { ok: true, id: t.id, url: t.url };
    },
    async navigate(url) {
      await ensure();
      const t = await activeTarget();
      await cdpSend(t.webSocketDebuggerUrl, 'Page.enable');
      await cdpSend(t.webSocketDebuggerUrl, 'Page.navigate', { url });
      return { ok: true, id: t.id, url };
    },
    async readPage() {
      await ensure();
      const t = await activeTarget();
      const res = await cdpSend(t.webSocketDebuggerUrl, 'Runtime.evaluate', {
        expression: `(()=>{const el=document.querySelector('article, main')||document.body;return {title:document.title,url:location.href,text:(el.innerText||'').slice(0,12000)}})()`,
        returnByValue: true,
      });
      return res.result && res.result.value;
    },
    async screenshot() {
      await ensure();
      const t = await activeTarget();
      const res = await cdpSend(t.webSocketDebuggerUrl, 'Page.captureScreenshot', { format: 'jpeg', quality: 55 });
      return res && res.data;
    },
    async activateTab(match) {
      await ensure();
      const pages = await listTargets();
      const needle = String(match).toLowerCase();
      const hit = pages.find(t => ((t.title || '') + ' ' + (t.url || '')).toLowerCase().includes(needle));
      if (!hit) return { ok: false, error: 'No tab matches ' + match };
      await httpJson('GET', `http://127.0.0.1:${port}/json/activate/${hit.id}`);
      return { ok: true, id: hit.id, title: hit.title };
    },
    async closeTab(match) {
      await ensure();
      const pages = await listTargets();
      const needle = String(match).toLowerCase();
      const hit = pages.find(t => ((t.title || '') + ' ' + (t.url || '')).toLowerCase().includes(needle));
      if (!hit) return { ok: false, error: 'No tab matches ' + match };
      await httpJson('GET', `http://127.0.0.1:${port}/json/close/${hit.id}`);
      return { ok: true, closed: hit.id };
    },
  };
}

const desktop = makeClient(DESKTOP_PORT, ensureDesktop);
const mobile = makeClient(MOBILE_PORT, ensureMobile);

module.exports = { ...desktop, mobile };
