export default async function run(page) {
  await page.addInitScript(() => {
    const stored = {};
    const callback = fn => value => setTimeout(() => fn?.(value), 0);
    const chromeMock = {
      storage: {
        local: {
          get(keys, done) {
            const list = Array.isArray(keys) ? keys : [keys];
            const out = {};
            for (const key of list) if (key in stored) out[key] = stored[key];
            setTimeout(() => done(out), 0);
          },
          set(value, done) {
            Object.assign(stored, value);
            setTimeout(() => done?.(), 0);
          },
          remove(keys, done) {
            for (const key of Array.isArray(keys) ? keys : [keys]) delete stored[key];
            setTimeout(() => done?.(), 0);
          },
        },
      },
      tabs: {
        query: async () => [{ id: 7, windowId: 1, active: true }],
        create: async () => ({ id: 8 }),
      },
      scripting: {
        executeScript: async () => [{
          result: {
            title: 'Example Domain',
            url: 'https://example.com/',
            text: 'This example page explains a luminous test fixture with enough readable text to attach.',
          },
        }],
      },
    };
    try {
      Object.defineProperty(window, 'chrome', { value: chromeMock, configurable: true, writable: true });
    } catch {
      window.chrome = chromeMock;
    }
  });
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('file:///D:/Vivaldi-AI-Chat/panel.html', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.provider-card[data-provider="reach"]');
  await page.waitForSelector('.empty-state');
  await page.waitForTimeout(350);
  await page.screenshot({ path: 'D:/Vivaldi-AI-Chat/test/ui-panel-clean.png' });
  const providerCount = await page.locator('.provider-card').count();
  const modelOptions = await page.locator('#modelSelect option').allTextContents();
  await page.locator('#attachPageInlineButton').click();
  await page.waitForSelector('#pageContextCard:not(.hidden)');
  const contextTitle = await page.locator('#pageContextTitle').innerText();
  await page.locator('#settingsButton').click();
  await page.waitForSelector('#settingsOverlay:not(.hidden)');
  const settingsVisible = await page.locator('.settings-panel').isVisible();
  const settingsText = await page.locator('.settings-panel').innerText();
  await page.locator('#closeSettingsButton').click();
  await page.locator('.provider-card[data-provider="cohere"]').click();
  const activeProvider = await page.locator('.provider-card.active').getAttribute('data-provider');
  await page.locator('#promptInput').fill('Hello from QA');
  await page.locator('#sendButton').click();
  await page.waitForSelector('.toast.error');
  const toastText = await page.locator('.toast.error').first().innerText();
  await page.locator('#closeSettingsButton').click();
  await page.waitForSelector('#settingsOverlay.hidden', { state: 'attached' });
  return {
    providerCount,
    modelOptions,
    contextTitle,
    settingsVisible,
    mentionsAllProviders: ['REACH', 'Cohere', 'Codex', 'Devin'].every(name => settingsText.includes(name)),
    activeProvider,
    toastText,
    composerVisible: await page.locator('.composer-wrap').isVisible(),
  };
}
