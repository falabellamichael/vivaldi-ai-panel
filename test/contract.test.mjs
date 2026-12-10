import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('manifest is valid MV3 and all referenced local files exist', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.side_panel.default_path, 'panel.html');
  assert.equal(manifest.background.service_worker, 'background.js');
  for (const file of ['panel.html', 'panel.css', 'panel.js', 'background.js']) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} exists`);
  }
  for (const icon of Object.values(manifest.icons)) {
    assert.ok(fs.existsSync(path.join(root, icon)), `${icon} exists`);
  }
  assert.ok(manifest.host_permissions.includes('https://192-102-139-28.sslip.io/*'));
  assert.ok(manifest.host_permissions.includes('https://api.cohere.com/*'));
});

test('panel DOM contains every element id referenced by panel.js', () => {
  const html = read('panel.html');
  const js = read('panel.js');
  const ids = [...js.matchAll(/\$\('([^']+)'\)/g)].map(match => match[1]);
  assert.ok(ids.length > 25, 'expected the panel script to reference its controls');
  for (const id of new Set(ids)) {
    assert.match(html, new RegExp(`id=["']${id}["']`), `#${id} exists in panel.html`);
  }
  for (const provider of ['reach', 'codex', 'devin', 'cohere']) {
    assert.match(html, new RegExp(`data-provider=["']${provider}["']`));
    assert.ok(js.includes(`${provider}:`), `${provider} is configured in panel.js`);
  }
});

test('extension shell has no inline scripts or remote assets', () => {
  const html = read('panel.html');
  assert.doesNotMatch(html, /<script(?![^>]+src=)[^>]*>/i);
  const withoutAnchors = html.replace(/<a\s[^>]*>/gi, "");
  assert.doesNotMatch(withoutAnchors, /(?:src|href)=["']https?:\/\//i);
  assert.match(html, /<link rel="stylesheet" href="panel\.css">/);
  assert.match(html, /<script src="panel\.js"><\/script>/);
});

test('bridge server enforces pairing, auth, CORS, and NDJSON errors', async t => {
  const port = 47900 + Math.floor(Math.random() * 700);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vivaldi-ai-bridge-test-'));
  const child = spawn(process.execPath, [path.join(root, 'bridge', 'server.js')], {
    env: { ...process.env, VIVALDI_AI_BRIDGE_PORT: String(port), VIVALDI_AI_BRIDGE_HOME: home },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  try {
    const deadline = Date.now() + 8000;
    let health;
    while (Date.now() < deadline) {
      try {
        health = await fetch(`http://127.0.0.1:${port}/health`);
        if (health.ok) break;
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(health?.ok, `bridge started${stderr ? `: ${stderr}` : ''}`);

    const badPair = await fetch(`http://127.0.0.1:${port}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(badPair.status, 403);

    const pair = await fetch(`http://127.0.0.1:${port}/api/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vivaldi-AI-Panel': 'pair' },
      body: '{}',
    });
    assert.equal(pair.status, 200);
    const { token } = await pair.json();
    assert.equal(typeof token, 'string');
    assert.ok(token.length >= 32);

    const unauthorized = await fetch(`http://127.0.0.1:${port}/api/provider-status`, { headers: { Authorization: 'Bearer wrong' } });
    assert.equal(unauthorized.status, 401);

    const status = await fetch(`http://127.0.0.1:${port}/api/provider-status`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(status.status, 200);
    const statusBody = await status.json();
    assert.ok('codex' in statusBody.providers);
    assert.ok('devin' in statusBody.providers);

    const hostile = await fetch(`http://127.0.0.1:${port}/health`, { headers: { Origin: 'https://evil.example' } });
    assert.equal(hostile.status, 403);

    const reachPreflight = await fetch(`http://127.0.0.1:${port}/api/reach/chat`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'chrome-extension://cimoohehieeoabocnihoplboagcejpnj',
        'Access-Control-Request-Headers': 'authorization,content-type,x-reach-token,idempotency-key',
      },
    });
    assert.equal(reachPreflight.status, 204);
    assert.match(reachPreflight.headers.get('access-control-allow-headers') || '', /X-Reach-Token/);
    assert.match(reachPreflight.headers.get('access-control-allow-headers') || '', /Idempotency-Key/);

    const reachUnauthorized = await fetch(`http://127.0.0.1:${port}/api/reach/models`, { headers: { Authorization: 'Bearer wrong' } });
    assert.equal(reachUnauthorized.status, 401);

    const chat = await fetch(`http://127.0.0.1:${port}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ provider: 'wrong', model: 'x', messages: [{ role: 'user', content: 'hello' }] }),
    });
    assert.equal(chat.status, 200);
    const ndjson = await chat.text();
    assert.match(ndjson, /"type":"error"/);
    assert.match(ndjson, /provider must be codex or devin/);
  } finally {
    if (child.exitCode === null && !child.killed) {
      const closed = new Promise(resolve => child.once('close', resolve));
      child.kill();
      await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 2500))]);
    }
    fs.rmSync(home, { recursive: true, force: true });
  }
});
