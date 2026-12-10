'use strict';
// Edge control via Chrome DevTools Protocol.
// Uses a dedicated automation profile so the user's real Edge stays untouched.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const DEBUG_PORT = 9222;
const PROFILE_DIR = path.join(os.homedir(), 'AppData', 'Local', 'vivaldi-ai-panel', 'edge-mcp-profile');
const EDGE_CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
let launchPromise = null;

function findEdge() {
  return EDGE_CANDIDATES.find(p => fs.existsSync(p));
}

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

async function ensureEdge() {
  try {
    await httpJson('GET', `http://127.0.0.1:${DEBUG_PORT}/json/version`);
    return true;
  } catch (e) { /* not up */ }
  if (launchPromise) return launchPromise;
  launchPromise = (async () => {
    const exe = findEdge();
    if (!exe) throw new Error('Edge not found on this machine.');
    fs.mkdirSync(PROFILE_DIR, { recursive: true });
    spawn(exe, [
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${PROFILE_DIR}`,
      '--no-first-run',
      '--no-default-browser-check',
    ], { detached: true, stdio: 'ignore' }).unref();
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 500));
      try { await httpJson('GET', `http://127.0.0.1:${DEBUG_PORT}/json/version`); return true; } catch (e) {}
    }
    throw new Error('Edge did not expose its debug port.');
  })().finally(() => { launchPromise = null; });
  return launchPromise;
}

async function listTargets() {
  const targets = await httpJson('GET', `http://127.0.0.1:${DEBUG_PORT}/json/list`);
  return (targets || []).filter(t => t.type === 'page');
}

// One-shot CDP call over the page-level WebSocket.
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
  if (!pages.length) throw new Error('No open tabs in the automation Edge.');
  return pages[0];
}

async function listTabs() {
  await ensureEdge();
  const pages = await listTargets();
  return pages.map(t => ({ id: t.id, title: t.title, url: t.url }));
}

async function openTab(url) {
  await ensureEdge();
  const t = await httpJson('PUT', `http://127.0.0.1:${DEBUG_PORT}/json/new?${encodeURIComponent(url)}`);
  return { ok: true, id: t.id, url: t.url };
}

async function navigate(url) {
  await ensureEdge();
  const t = await activeTarget();
  await cdpSend(t.webSocketDebuggerUrl, 'Page.enable');
  await cdpSend(t.webSocketDebuggerUrl, 'Page.navigate', { url });
  return { ok: true, id: t.id, url };
}

async function readPage() {
  await ensureEdge();
  const t = await activeTarget();
  const res = await cdpSend(t.webSocketDebuggerUrl, 'Runtime.evaluate', {
    expression: `(()=>{const el=document.querySelector('article, main')||document.body;return {title:document.title,url:location.href,text:(el.innerText||'').slice(0,12000)}})()`,
    returnByValue: true,
  });
  return res.result && res.result.value;
}

async function screenshot() {
  await ensureEdge();
  const t = await activeTarget();
  const res = await cdpSend(t.webSocketDebuggerUrl, 'Page.captureScreenshot', { format: 'jpeg', quality: 55 });
  return res && res.data; // base64 jpeg
}

async function activateTab(match) {
  await ensureEdge();
  const pages = await listTargets();
  const needle = String(match).toLowerCase();
  const hit = pages.find(t => ((t.title || '') + ' ' + (t.url || '')).toLowerCase().includes(needle));
  if (!hit) return { ok: false, error: 'No tab matches ' + match };
  await httpJson('GET', `http://127.0.0.1:${DEBUG_PORT}/json/activate/${hit.id}`);
  return { ok: true, id: hit.id, title: hit.title };
}

async function closeTab(match) {
  await ensureEdge();
  const pages = await listTargets();
  const needle = String(match).toLowerCase();
  const hit = pages.find(t => ((t.title || '') + ' ' + (t.url || '')).toLowerCase().includes(needle));
  if (!hit) return { ok: false, error: 'No tab matches ' + match };
  await httpJson('GET', `http://127.0.0.1:${DEBUG_PORT}/json/close/${hit.id}`);
  return { ok: true, closed: hit.id };
}

module.exports = { listTabs, openTab, navigate, readPage, screenshot, activateTab, closeTab };
