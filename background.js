'use strict';

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

chrome.runtime.onStartup.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

chrome.action.onClicked.addListener(async tab => {
  try {
    if (chrome.sidePanel?.open && tab?.windowId !== undefined) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
    }
  } catch (error) {
    console.warn('[Vivaldi AI Panel] Side panel open failed', error);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'ai-panel-nav') return false;
  (async () => {
    try {
      const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
      if (msg.nav === 'open' && msg.url) {
        await chrome.tabs.create({ url: msg.url, windowId: win?.id });
      } else if (msg.nav === 'navigate' && msg.url) {
        const [tab] = await chrome.tabs.query({ active: true, windowId: win?.id });
        if (tab?.id) await chrome.tabs.update(tab.id, { url: msg.url });
      } else if (msg.nav === 'switch' && msg.match) {
        const tabs = win?.id ? await chrome.tabs.query({ windowId: win.id }) : [];
        const needle = String(msg.match).toLowerCase();
        const hit = tabs.find(t => ((t.title || '') + ' ' + (t.url || '')).toLowerCase().includes(needle));
        if (hit?.id) await chrome.tabs.update(hit.id, { active: true });
      }
      sendResponse({ ok: true });
    } catch (e) { sendResponse({ ok: false, error: String(e) }); }
  })();
  return true;
});

// Pull-based command channel: the web panel cannot message this worker,
// so it posts navigation commands to the bridge and this worker long-polls.
const NAV_BRIDGE = 'http://127.0.0.1:47832';
async function execNavCommand(cmd) {
  let report = null;
  try {
    const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    if (cmd.action === 'open' && cmd.url) {
      const t = await chrome.tabs.create({ url: cmd.url, windowId: win == null ? undefined : win.id });
      report = { ok: true, tabId: t && t.id };
    } else if (cmd.action === 'navigate' && cmd.url) {
      const tabs = await chrome.tabs.query({ active: true, windowId: win == null ? undefined : win.id });
      if (tabs[0] && tabs[0].id) { await chrome.tabs.update(tabs[0].id, { url: cmd.url }); report = { ok: true, tabId: tabs[0].id }; }
      else report = { ok: false, error: 'No active tab to navigate.' };
    } else if (cmd.action === 'switch' && cmd.match) {
      const tabs = win && win.id ? await chrome.tabs.query({ windowId: win.id }) : [];
      const needle = String(cmd.match).toLowerCase();
      const hit = tabs.find(t => ((t.title || '') + ' ' + (t.url || '')).toLowerCase().includes(needle));
      if (hit && hit.id) { await chrome.tabs.update(hit.id, { active: true }); report = { ok: true, tabId: hit.id, title: hit.title }; }
      else report = { ok: false, error: 'No tab matches ' + cmd.match };
    } else if (cmd.action === 'list_tabs') {
      const tabs = await chrome.tabs.query({ windowId: win == null ? undefined : win.id });
      report = { ok: true, tabs: tabs.map(t => ({ id: t.id, title: t.title, url: t.url, active: !!t.active })) };
    } else if (cmd.action === 'read_page') {
      const tabs = await chrome.tabs.query({ active: true, windowId: win == null ? undefined : win.id });
      const tab = tabs[0];
      if (!tab || !tab.id || !/^https?:/i.test(tab.url || '')) {
        report = { ok: false, error: 'Active tab is not a readable web page.' };
      } else {
        try {
          const frames = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
              const el = document.querySelector('article, main') || document.body;
              return { title: document.title, url: location.href, text: (el.innerText || '').slice(0, 12000) };
            },
          });
          report = { ok: true, page: frames && frames[0] && frames[0].result };
        } catch (err) {
          report = { ok: false, error: 'Cannot read this page (host permission may be needed): ' + String(err && err.message ? err.message : err) };
        }
      }
    }
  } catch (e) {
    report = { ok: false, error: String(e && e.message ? e.message : e) };
  }
  if (cmd.id) {
    try {
      await fetch(NAV_BRIDGE + '/api/nav/result', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: cmd.id, ...report }),
      });
    } catch (e) { /* result channel down — non-fatal */ }
  }
}
let navPolling = false;
async function navPollLoop() {
  if (navPolling) return;
  navPolling = true;
  for (;;) {
    try {
      const res = await fetch(NAV_BRIDGE + '/api/nav/poll');
      const data = await res.json();
      const cmds = (data && data.commands) || [];
      for (const cmd of cmds) await execNavCommand(cmd);
    } catch (e) {
      await new Promise(r => setTimeout(r, 4000));
    }
  }
}
navPollLoop();
chrome.runtime.onStartup.addListener(() => { navPollLoop(); });
chrome.alarms?.create('nav-kick', { periodInMinutes: 0.5 });
chrome.alarms?.onAlarm.addListener(() => { navPollLoop().catch(() => {}); });
