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
