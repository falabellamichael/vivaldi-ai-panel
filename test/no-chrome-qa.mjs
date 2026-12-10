export default async function run(page) {
  const flowId = 'a'.repeat(64);
  await page.route('http://127.0.0.1:47832/api/reach/auth/start', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      flowId,
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      loginUrl: `https://192-102-139-28.sslip.io/wallet/connect#flow=${flowId}`,
    }),
  }));
  await page.route('http://127.0.0.1:47832/api/reach/auth/exchange', route => route.fulfill({
    status: 202,
    contentType: 'application/json',
    body: '{}',
  }));
  await page.route('http://127.0.0.1:47832/api/pair', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ token: 'qa-token', service: 'vivaldi-ai-panel-bridge' }),
  }));
  await page.route('http://127.0.0.1:47832/api/auth/start', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ status: 'pending', authUrl: 'https://example.test/oauth-signin', startedAt: new Date().toISOString() }),
  }));
  await page.route('http://127.0.0.1:47832/api/auth/status**', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ status: 'pending', error: null, token: false }),
  }));
  await page.route('http://127.0.0.1:47832/health', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: true, service: 'vivaldi-ai-panel-bridge' }),
  }));
  await page.route('http://127.0.0.1:47832/api/provider-status', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ online: true, providers: {} }),
  }));
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('file:///D:/Vivaldi-AI-Chat/panel.html', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.provider-card[data-provider="reach"]');
  await page.locator('#settingsButton').click();
  await page.waitForSelector('#settingsOverlay:not(.hidden)');
  await page.locator('#reachSignInButton').click();
  await page.waitForSelector('#authLaunchLink:not(.hidden)');
  const reachHref = await page.locator('#authLaunchLink').getAttribute('href');
  await page.goto('file:///D:/Vivaldi-AI-Chat/panel.html', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.provider-card[data-provider="reach"]');
  await page.locator('#settingsButton').click();
  await page.waitForSelector('#settingsOverlay:not(.hidden)');
  await page.locator('#codexSignInButton').scrollIntoViewIfNeeded();
  await page.locator('#codexSignInButton').click();
  await page.waitForFunction(() => document.getElementById('authLaunchLink')?.href.includes('example.test'));
  const codexHref = await page.locator('#authLaunchLink').getAttribute('href');
  return {
    settingsOpened: await page.locator('#settingsOverlay:not(.hidden)').isVisible(),
    reachHref,
    codexHref,
    reachManualLinkWorks: reachHref.includes(flowId),
    codexManualLinkWorks: codexHref.includes('example.test/oauth-signin'),
  };
}
