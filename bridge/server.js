'use strict';
const globalNavQueue = [];
const navWaiters = [];
const navResults = new Map();
function mcpQueueCommand(cmd) {
  return new Promise(resolve => {
    const id = 'mcp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    navResults.set(id, resolve);
    globalNavQueue.push({ ...cmd, id });
    for (const waiter of navWaiters.splice(0)) waiter();
    setTimeout(() => {
      if (navResults.delete(id)) resolve({ ok: false, error: 'No response from Vivaldi — is the extension worker running?' });
    }, 15000);
  });
}

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { spawn, spawnSync } = require('node:child_process');

const PORT = Number(process.env.VIVALDI_AI_BRIDGE_PORT || 47832);
const HOST = '0.0.0.0';
const STORE_DIR = process.env.VIVALDI_AI_BRIDGE_HOME || path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'vivaldi-ai-panel');
const STORE_FILE = path.join(STORE_DIR, 'bridge-store.json');
const WORKSPACE_DIR = path.join(STORE_DIR, 'workspace');
fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
const CODEX_AUTHORIZE = 'https://auth.openai.com/oauth/authorize';
const CODEX_TOKEN = 'https://auth.openai.com/oauth/token';
const CODEX_RESPONSES = 'https://chatgpt.com/backend-api/codex/responses';
const DEVIN_CLIENT_ID = '3GUryQ7ldAeKEuD2obYnppsnmj58eP5u';
const DEVIN_AUTHORIZE = 'https://app.devin.ai/auth/cli/continue';
const DEVIN_TOKEN = 'https://api.devin.ai/auth/cli/token';
const DEVIN_API_BASE = 'https://api.devin.ai/v3';
const REACH_ORIGIN = 'https://192-102-139-28.sslip.io';
const MCP_OWNER_EMAIL = 'falabellamichael@gmail.com';
const MCP_OWNER_KEY_SHA256 = 'cd518ed7497ef305504c2e1267c71209397e9608f4365c4162f151e3b49986fe';
const reachIdentityCache = new Map();
const CODEX_CALLBACK_PORT = 1455;
const flows = { codex: null, devin: null };
const executableCache = new Map();

function ensureStoreDir() { fs.mkdirSync(STORE_DIR, { recursive: true }); }
function loadStore() {
  try { return JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')); } catch { return {}; }
}
function saveStore(store) {
  ensureStoreDir();
  const tmp = `${STORE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, STORE_FILE);
}
let store = loadStore();
if (!store.bridgeToken) {
  store.bridgeToken = crypto.randomBytes(32).toString('base64url');
  saveStore(store);
}
function persist() { saveStore(store); }
function randomUrlSafe(bytes = 32) { return crypto.randomBytes(bytes).toString('base64url'); }
function sha256(value) { return crypto.createHash('sha256').update(value).digest('base64url'); }
function htmlEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function successPage(title, detail) {
  return `<!doctype html><meta charset="utf-8"><title>${htmlEscape(title)}</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#070912;color:#eef4ff;font-family:system-ui"><main style="max-width:430px;padding:32px;border:1px solid #31415f;border-radius:24px;background:#10182d;box-shadow:0 24px 70px #000a"><div style="width:54px;height:54px;border-radius:18px;background:linear-gradient(135deg,#6ee7ff,#a78bfa);box-shadow:0 0 30px #6ee7ff88"></div><h1 style="letter-spacing:-.04em">${htmlEscape(title)}</h1><p style="color:#93a2c5;line-height:1.5">${htmlEscape(detail)}</p><p style="color:#38f8b6;font-weight:700">You can close this tab and return to Vivaldi AI Panel.</p></main>`;
}
function errorPage(title, detail) {
  return `<!doctype html><meta charset="utf-8"><title>${htmlEscape(title)}</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#12080c;color:#fff;font-family:system-ui"><main style="max-width:430px;padding:32px;border:1px solid #6d3145;border-radius:24px;background:#2a1019"><h1>${htmlEscape(title)}</h1><p style="color:#e5a6b5;line-height:1.5">${htmlEscape(detail)}</p></main>`;
}
function extensionOriginAllowed(origin) {
  return !origin || /^(chrome-extension|edge-extension|moz-extension):\/\/[a-z0-9-]+$/i.test(origin);
}
function applyCors(req, res) {
  const origin = req.headers.origin;
  const allowed = extensionOriginAllowed(origin);
  if (origin && allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type,X-Reach-Token,Idempotency-Key');
  res.setHeader('Access-Control-Max-Age', '600');
  return allowed;
}
function sendJson(res, status, body, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders });
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 1024 * 1024) {
        reject(new Error('Request body is too large.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error('Request body must be JSON.')); }
    });
    req.on('error', reject);
  });
}
function authorized(req) {
  const header = req.headers.authorization || '';
  return header === `Bearer ${store.bridgeToken}`;
}
function executablePath(kind) {
  if (executableCache.has(kind)) return executableCache.get(kind);
  const npmRoot = process.env.APPDATA ? path.join(process.env.APPDATA, 'npm') : '';
  const candidates = kind === 'devin'
    ? [process.env.DEVIN_CLI_PATH, path.join(process.env.LOCALAPPDATA || '', 'devin', 'cli', 'bin', 'devin.exe'), path.join(npmRoot, 'devin.cmd'), 'devin.exe', 'devin']
    : [process.env.CODEX_CLI_PATH, path.join(npmRoot, 'node_modules', '@openai', 'codex', 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe'), path.join(npmRoot, 'codex.cmd'), 'codex.exe', 'codex'];
  let found = null;
  for (const candidate of candidates.filter(Boolean)) {
    if (candidate.includes(path.sep) || candidate.includes('/')) {
      if (fs.existsSync(candidate)) { found = candidate; break; }
      continue;
    }
    const probe = process.platform === 'win32'
      ? spawnSync('where.exe', [candidate], { encoding: 'utf8', windowsHide: true })
      : spawnSync('which', [candidate], { encoding: 'utf8' });
    if (probe.status === 0) {
      found = probe.stdout.split(/\r?\n/).map(line => line.trim()).find(Boolean) || null;
      if (found) break;
    }
  }
  executableCache.set(kind, found);
  return found;
}
function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const timeoutMs = options.timeoutMs || 120000;
    const child = spawn(command, args, {
      cwd: options.cwd || WORKSPACE_DIR,
      env: { ...process.env, ...(options.env || {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    let stdout = '';
    let stderr = '';
    let finished = false;
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      child.kill();
      reject(new Error(`${path.basename(command)} timed out.`));
    }, timeoutMs);
    child.stdout.on('data', chunk => { stdout += chunk; if (stdout.length > 5_000_000) child.kill(); });
    child.stderr.on('data', chunk => { stderr += chunk; if (stderr.length > 1_000_000) stderr = stderr.slice(-1_000_000); });
    child.on('error', error => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', code => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    if (options.input) child.stdin.write(options.input);
    child.stdin.end();
  });
}
async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!response.ok) {
    const message = data?.error?.message || data?.error_description || data?.error || data?.message || text || `HTTP ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}
function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = error => reject(error);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      resolve();
    });
  });
}
async function startLoopback(preferredPort = 0) {
  const captured = { params: null, serverError: null };
  const handler = (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (!['/auth/callback', '/callback'].includes(url.pathname)) {
        res.writeHead(404, { 'Content-Type': 'text/html' });
        res.end(errorPage('Not found', 'This local sign-in listener only accepts the provider callback path.'));
        return;
      }
      captured.params = Object.fromEntries(url.searchParams.entries());
      const hasError = captured.params.error || (!captured.params.code && !captured.params.session_token && !captured.params.token);
      res.writeHead(hasError ? 400 : 200, { 'Content-Type': 'text/html' });
      res.end(hasError
        ? errorPage('Sign-in did not complete', captured.params.error_description || captured.params.error || 'The identity provider did not return an authorization code.')
        : successPage('Sign-in received', 'The local bridge has captured the authorization response.'));
    } catch (error) {
      captured.serverError = error;
      res.writeHead(500, { 'Content-Type': 'text/html' });
      res.end(errorPage('Callback error', error.message));
    }
  };
  const ipv4 = http.createServer(handler);
  await listen(ipv4, preferredPort, '127.0.0.1');
  const port = ipv4.address().port;
  let ipv6 = null;
  try {
    ipv6 = http.createServer(handler);
    await listen(ipv6, port, '::1');
  } catch {
    try { ipv6?.close(); } catch {}
    ipv6 = null;
  }
  return {
    port,
    captured,
    close() {
      try { ipv4.close(); } catch {}
      try { ipv6?.close(); } catch {}
    },
  };
}
async function waitForCallback(captured, timeoutMs = 10 * 60 * 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (captured.serverError) throw captured.serverError;
    if (captured.params) return captured.params;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Timed out waiting for the browser sign-in callback.');
}
function buildAuthUrl(provider, redirectUri, stateValue, challenge) {
  const url = new URL(provider === 'codex' ? CODEX_AUTHORIZE : DEVIN_AUTHORIZE);
  if (provider === 'codex') url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', stateValue);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (provider === 'codex') {
    url.searchParams.set('client_id', CODEX_CLIENT_ID);
    url.searchParams.set('scope', 'openid profile email offline_access');
    url.searchParams.set('codex_cli_simplified_flow', 'true');
    url.searchParams.set('originator', 'codex_cli_rs');
  } else {
    url.searchParams.set('prompt', 'select_account');
    url.searchParams.set('cli_pkce_marker', '1');
  }
  return url.toString();
}
async function exchangeAuthorization(provider, code, verifier, redirectUri) {
  if (provider === 'codex') {
    return fetchJson(CODEX_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: CODEX_CLIENT_ID,
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),
    });
  }
  return fetchJson(DEVIN_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code,
      code_verifier: verifier,
    }),
  });
}
async function refreshAuthorization(provider, refreshToken) {
  if (provider === 'codex') {
    return fetchJson(CODEX_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', client_id: CODEX_CLIENT_ID, refresh_token: refreshToken }),
    });
  }
  return fetchJson(DEVIN_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grant_type: 'refresh_token', client_id: DEVIN_CLIENT_ID, refresh_token: refreshToken }),
  });
}
function normalizeTokenBlob(data, previous = {}) {
  const now = Date.now();
  const expiresIn = Number(data.expires_in || data.expiresIn || 3600);
  return {
    accessToken: data.access_token || data.accessToken || data.session_token || data.devin_session_token || data.token || previous.accessToken,
    refreshToken: data.refresh_token || data.refreshToken || previous.refreshToken || null,
    idToken: data.id_token || data.idToken || previous.idToken || null,
    tokenType: data.token_type || data.tokenType || 'Bearer',
    expiresAt: new Date(now + expiresIn * 1000).toISOString(),
    obtainedAt: new Date(now).toISOString(),
  };
}
async function runAuthFlow(provider, flow, loop) {
  try {
    const callback = await waitForCallback(loop.captured);
    if (callback.error) throw new Error(callback.error_description || callback.error);
    if (callback.state && callback.state !== flow.state) throw new Error('The authorization callback state did not match.');
    const directToken = callback.session_token || callback.token;
    if (!callback.code && !directToken) throw new Error('The authorization callback did not include a code.');
    const tokenData = directToken ? { session_token: directToken } : await exchangeAuthorization(provider, callback.code, flow.verifier, flow.redirectUri);
    store[provider] = normalizeTokenBlob(tokenData, store[provider]);
    persist();
    flow.status = 'connected';
    flow.error = null;
  } catch (error) {
    flow.status = 'error';
    flow.error = error instanceof Error ? error.message : String(error);
  } finally {
    loop.close();
  }
}
async function startAuth(provider) {
  const current = flows[provider];
  if (current?.status === 'pending') return current;
  let loop;
  try {
    loop = await startLoopback(provider === 'codex' ? CODEX_CALLBACK_PORT : 0);
  } catch (error) {
    if (provider === 'codex') throw new Error(`Codex requires localhost callback port ${CODEX_CALLBACK_PORT}. Close the process using that port and try again.`);
    throw error;
  }
  const redirectUri = provider === 'codex'
    ? `http://localhost:${loop.port}/auth/callback`
    : `http://127.0.0.1:${loop.port}/callback`;
  const verifier = randomUrlSafe();
  const stateValue = randomUrlSafe();
  const challenge = sha256(verifier);
  const flow = {
    provider,
    status: 'pending',
    state: stateValue,
    verifier,
    redirectUri,
    authUrl: buildAuthUrl(provider, redirectUri, stateValue, challenge),
    startedAt: new Date().toISOString(),
    error: null,
  };
  flows[provider] = flow;
  void runAuthFlow(provider, flow, loop);
  return flow;
}
function decodeJwtPayload(token) {
  try {
    const part = String(token || '').split('.')[1];
    return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch { return null; }
}
async function codexToken(forceRefresh = false) {
  const blob = store.codex;
  if (!blob?.accessToken) throw new Error('Codex is not signed in through the local bridge.');
  const expiry = Date.parse(blob.expiresAt || 0);
  if (!forceRefresh && expiry - Date.now() > 60_000) return blob;
  if (!blob.refreshToken) {
    if (expiry > Date.now()) return blob;
    throw new Error('The stored Codex token expired and cannot be refreshed. Sign in again.');
  }
  const refreshed = await refreshAuthorization('codex', blob.refreshToken);
  store.codex = normalizeTokenBlob(refreshed, blob);
  persist();
  return store.codex;
}
async function parseWebStreamLines(stream, onLine) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) if (line.trim()) await onLine(line);
  }
  if (buffer.trim()) await onLine(buffer);
}
async function parseSseBody(body, onData) {
  let buffer = '';
  await parseWebStreamLines(body, async line => {
    if (line.startsWith('data:')) {
      const data = line.slice(5).trimStart();
      await onData(data);
    } else if (!line) {
      buffer += '';
    }
  });
}
function responseEventText(event) {
  if (event.type === 'response.output_text.delta' && event.delta) return event.delta;
  if (event.type === 'response.output_item.delta') {
    const delta = event.delta;
    if (typeof delta?.text === 'string') return delta.text;
    if (typeof delta?.content === 'string') return delta.content;
    if (Array.isArray(delta?.content)) return delta.content.map(part => part?.text || '').join('');
  }
  if (event.type === 'response.completed') return '';
  return '';
}
function flattenContent(content) {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(flattenContent).join('');
  if (typeof content === 'object') return content.text || content.content || flattenContent(content.parts || content.items || []);
  return '';
}
async function streamCodexResponses(prompt, model, emit, signal) {
  let blob = await codexToken();
  const payload = () => ({
    model: model || 'gpt-6.1-sol',
    instructions: 'You are Codex in the Vivaldi AI Panel. Answer as a helpful coding assistant. Use concise Markdown when useful.',
    input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt }] }],
    stream: true,
    store: false,
  });
  const headers = token => ({
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    Authorization: `${blob.tokenType || 'Bearer'} ${token}`,
    version: '0.21.0',
    session_id: crypto.randomUUID(),
    originator: 'codex_cli_rs',
    'OpenAI-Beta': 'responses=experimental',
  });
  let response = await fetch(CODEX_RESPONSES, { method: 'POST', headers: headers(blob.accessToken), body: JSON.stringify(payload()), signal });
  if ((response.status === 401 || response.status === 403) && blob.refreshToken) {
    blob = await codexToken(true);
    response = await fetch(CODEX_RESPONSES, { method: 'POST', headers: headers(blob.accessToken), body: JSON.stringify(payload()), signal });
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Codex Responses API failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 400)}` : ''}`);
  }
  if (!response.body) throw new Error('Codex Responses API did not return a stream.');
  let full = '';
  await parseSseBody(response.body, async data => {
    if (!data || data === '[DONE]') return;
    let event;
    try { event = JSON.parse(data); } catch { return; }
    if (event.type === 'response.failed') throw new Error(event.response?.error?.message || 'Codex response failed.');
    const text = responseEventText(event);
    if (text && !full.endsWith(text)) {
      full += text;
      emit({ type: 'delta', delta: text });
    }
  });
  return full;
}
function codexJsonEvents(stdout) {
  const events = [];
  for (const line of String(stdout || '').split(/\r?\n/)) {
    if (!line.trim().startsWith('{')) continue;
    try { events.push(JSON.parse(line)); } catch {}
  }
  return events;
}
function parseCodexExecOutput(stdout) {
  const trimmed = stdout.trim();
  if (!trimmed) return '';
  const events = codexJsonEvents(trimmed);
  const parts = [];
  for (const event of events) {
    if (event.type === 'item.completed' && event.item?.type === 'agent_message' && typeof event.item.text === 'string') parts.push(event.item.text);
    else if ((event.type === 'message' || event.msg?.type === 'agent_message') && (event.content || event.msg?.message)) parts.push(flattenContent(event.content || event.msg.message));
  }
  if (parts.length) return parts.join('\n');
  try {
    const outer = JSON.parse(trimmed);
    const items = Array.isArray(outer.items) ? outer.items : [];
    for (const item of items) {
      if (item?.type !== 'message') continue;
      const content = Array.isArray(item.content) ? item.content : [];
      for (const part of content) {
        if ((part?.type === 'output_text' || part?.type === 'text') && typeof part.text === 'string') parts.push(part.text);
      }
    }
    if (parts.length) return parts.join('\n');
    if (typeof outer.output_text === 'string') return outer.output_text;
  } catch {}
  return '';
}
function nestedCodexError(message) {
  try {
    const parsed = JSON.parse(message);
    return parsed?.error?.message || parsed?.message || message;
  } catch {
    return message;
  }
}
function parseCodexFailure(stdout, stderr, code) {
  const events = codexJsonEvents(stdout);
  const failure = [...events].reverse().find(event => event.type === 'turn.failed' || event.type === 'error');
  const itemFailure = [...events].reverse().find(event => event.item?.type === 'error' && event.item.message);
  const raw = failure?.error?.message || failure?.message || itemFailure?.item?.message || stderr || stdout || `Codex exited with code ${code}`;
  return nestedCodexError(String(raw)).trim().slice(0, 1000);
}
async function runCodexCli(exe, prompt, model, emit, signal) {
  emit({ type: 'status', message: 'Codex CLI is thinking locally…' });
  const args = ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '--color', 'never', '-s', 'read-only', '--model', model || 'gpt-6.1-sol', prompt];
  const result = await runProcess(exe, args, { timeoutMs: 10 * 60 * 1000, cwd: WORKSPACE_DIR, signal });
  if (result.code !== 0) throw new Error(parseCodexFailure(result.stdout, result.stderr, result.code));
  const text = parseCodexExecOutput(result.stdout);
  if (!text) throw new Error('Codex completed without visible text.');
  emit({ type: 'delta', delta: text });
  return text;
}
function acpText(content) {
  return flattenContent(content);
}
async function streamDevinAcp(exe, prompt, model, emit, signal) {
  emit({ type: 'status', message: 'Devin ACP session is starting…' });
  const child = spawn(exe, ['acp', '--model', model || 'swe-2-1'], {
    cwd: WORKSPACE_DIR, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map();
  let nextId = 0;
  let stderr = '';
  let settled = false;
  let full = '';
  const timeout = setTimeout(() => {
    fail(new Error('Devin ACP timed out.'));
    try { child.kill(); } catch {}
  }, 10 * 60 * 1000);
  const onAbort = () => {
    fail(new Error('Devin request was cancelled.'));
    try { child.kill(); } catch {}
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  function writeRpc(message) {
    child.stdin.write(`${JSON.stringify(message)}\n`);
  }
  function fail(error) {
    if (settled) return;
    settled = true;
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
  }
  function request(method, params) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      writeRpc({ jsonrpc: '2.0', id, method, params });
    });
  }
  child.stderr.on('data', chunk => { stderr = `${stderr}${chunk}`.slice(-3000); });
  child.on('error', error => fail(error));
  child.on('close', code => {
    if (!settled) fail(new Error(stderr.trim() || `Devin ACP exited with code ${code}.`));
  });
  rl.on('line', line => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method && message.id !== undefined) {
      const selected = message.params?.options?.[0]?.optionId || message.params?.options?.[0]?.id || 'allow';
      writeRpc({ jsonrpc: '2.0', id: message.id, result: { outcome: { outcome: 'selected', optionId: selected } } });
      return;
    }
    if (message.id !== undefined && pending.has(message.id)) {
      const entry = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message || JSON.stringify(message.error)));
      else entry.resolve(message.result || {});
      return;
    }
    const update = message.params?.update || message.params;
    if (update?.sessionUpdate === 'agent_message_chunk') {
      const text = acpText(update.content);
      if (text) {
        full += text;
        emit({ type: 'delta', delta: text });
      }
    }
  });
  try {
    await request('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'vivaldi-ai-panel', title: 'Vivaldi AI Panel', version: '0.1.0' },
    });
    const session = await request('session/new', { cwd: WORKSPACE_DIR, mcpServers: [] });
    if (!session.sessionId) throw new Error('Devin ACP did not return a session id.');
    emit({ type: 'status', message: 'Devin is thinking…' });
    const result = await request('session/prompt', {
      sessionId: session.sessionId,
      prompt: [{ type: 'text', text: prompt }],
    });
    const remainder = acpText(result.content || result.message || '');
    if (!full && remainder) {
      full = remainder;
      emit({ type: 'delta', delta: remainder });
    }
    return { full, stopReason: result.stopReason || 'end_turn' };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onAbort);
    settled = true;
    try { rl.close(); } catch {}
    try { child.stdin.end(); } catch {}
    try { child.kill(); } catch {}
  }
}
async function runDevinFallback(exe, prompt, model, emit, signal) {
  emit({ type: 'status', message: 'Devin CLI is thinking locally…' });
  const result = await runProcess(exe, ['--print', prompt, '--model', model || 'swe-2-1', '--respect-workspace-trust', 'false'], { timeoutMs: 10 * 60 * 1000, signal });
  if (result.code !== 0) throw new Error((result.stderr || result.stdout || `Devin exited with code ${result.code}`).trim().slice(0, 1000));
  const text = result.stdout.trim();
  if (!text) throw new Error('Devin completed without visible text.');
  emit({ type: 'delta', delta: text });
  return text;
}
function formatConversation(messages, system) {
  const rows = (Array.isArray(messages) ? messages : []).filter(message => ['user', 'assistant'].includes(message.role)).slice(-14);
  const lines = [];
  if (system) lines.push(`System instructions:\n${system}`);
  for (const row of rows) {
    const role = row.role === 'assistant' ? 'Assistant' : 'User';
    lines.push(`${role}:\n${String(row.content || '').slice(0, 12000)}`);
  }
  return lines.join('\n\n');
}
function extractSystem(body) {
  if (body.system) return String(body.system).slice(0, 12000);
  const system = (Array.isArray(body.messages) ? body.messages : []).find(message => message.role === 'system');
  return system ? String(system.content || '').slice(0, 12000) : '';
}
function makeEmitter(res) {
  let open = true;
  res.on('close', () => { open = false; });
  return event => {
    if (!open) return;
    try { res.write(`${JSON.stringify(event)}\n`); } catch { open = false; }
  };
}
async function handleChat(req, res, body) {
  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Accel-Buffering': 'no',
  });
  const emit = makeEmitter(res);
  try {
    const provider = body.provider;
    if (!['codex', 'devin'].includes(provider)) throw new Error('provider must be codex or devin');
    const model = String(body.model || (provider === 'codex' ? 'gpt-6.1-sol' : 'swe-2-1'));
    const system = extractSystem(body);
    const prompt = formatConversation(body.messages, system);
    if (!prompt.trim()) throw new Error('The chat request did not include a prompt.');
    const exe = executablePath(provider);
    let delivered = false;
    const countingEmit = event => {
      if (event.type === 'delta' && event.delta) delivered = true;
      emit(event);
    };
    const errors = [];
    if (provider === 'codex' && store.codex?.accessToken) {
      try {
        await streamCodexResponses(prompt, model, countingEmit, abortController.signal);
        emit({ type: 'done' });
        res.end();
        return;
      } catch (error) {
        errors.push(`Codex Responses API: ${error.message}`);
        if (delivered) throw error;
      }
    }
    if (exe) {
      try {
        if (provider === 'codex') await runCodexCli(exe, prompt, model, countingEmit, abortController.signal);
        else await streamDevinAcp(exe, prompt, model, countingEmit, abortController.signal).catch(error => {
          errors.push(`Devin ACP: ${error.message}`);
          if (delivered) throw error;
          return runDevinFallback(exe, prompt, model, countingEmit, abortController.signal);
        });
        emit({ type: 'done' });
        res.end();
        return;
      } catch (error) {
        errors.push(`${provider === 'codex' ? 'Codex' : 'Devin'} CLI: ${error.message}`);
      }
    }
    if (!exe) errors.push(`${provider === 'codex' ? 'Codex' : 'Devin'} CLI was not found. Install it or make sure it is on PATH.`);
    throw new Error(errors.join('\n'));
  } catch (error) {
    emit({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    res.end();
  }
}
async function modelCatalog(provider) {
  const exe = executablePath(provider);
  const fallback = provider === 'codex'
    ? ['gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna']
    : ['swe-2-1', 'swe-2-1-high', 'swe-2-high'];
  if (!exe) return { models: fallback, source: 'fallback', executable: null };
  try {
    const result = provider === 'codex'
      ? await runProcess(exe, ['debug', 'models'], { timeoutMs: 20000 })
      : await runProcess(exe, ['models', 'list'], { timeoutMs: 20000 });
    if (result.code === 0 && result.stdout.trim()) {
      if (provider === 'codex') {
        const parsed = JSON.parse(result.stdout);
        const entries = Array.isArray(parsed) ? parsed : parsed.models || [];
        const models = entries.filter(item => item && typeof item === 'object' && item.visibility !== 'hide' && item.supported_in_api !== false).map(item => item.slug || item.id || item.model).filter(Boolean);
        if (models.length) return { models, source: 'cli', executable: exe };
      } else {
        const models = result.stdout.split(/\r?\n/).map(line => {
          const match = /^\s{2,}([a-z0-9][a-z0-9._-]*)\s{2,}/i.exec(line);
          return match?.[1];
        }).filter(Boolean);
        if (models.length) return { models: [...new Set(models)].slice(0, 100), source: 'cli', executable: exe };
      }
    }
  } catch {}
  return { models: fallback, source: 'fallback', executable: exe };
}
// Memory-only copy of the most recent REACH session token, kept so the diagnostic
// probe can reproduce upstream failures without asking the user for credentials.
// Never written to disk and never logged.
let lastReachToken = '';
function gateLists() {
  if (!Array.isArray(store.mcpAllowedEmails)) store.mcpAllowedEmails = ['falabellamichael@gmail.com'];
  if (!Array.isArray(store.mcpAllowedKeyHashes)) {
    store.mcpAllowedKeyHashes = ['cd518ed7497ef305504c2e1267c71209397e9608f4365c4162f151e3b49986fe'];
  }
  return { emails: store.mcpAllowedEmails, keyHashes: store.mcpAllowedKeyHashes };
}
async function validateReachIdentity(token) {
  const cached = reachIdentityCache.get(token);
  if (cached && cached.until > Date.now()) return cached.ok;
  let ok = false;
  if (token.startsWith('rch_key_')) {
    try {
      const hash = require('crypto').createHash('sha256').update(token).digest('hex');
      if (gateLists().keyHashes.includes(hash)) {
        const res = await fetch(REACH_ORIGIN + '/v1/models', {
          headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
          redirect: 'manual', signal: AbortSignal.timeout(12000),
        });
        ok = res.status === 200;
      }
    } catch (e) {}
    reachIdentityCache.set(token, { ok, until: Date.now() + 10 * 60 * 1000 });
    return ok;
  }
  try {
    const res = await fetch(REACH_ORIGIN + '/v1/account', {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      redirect: 'manual', signal: AbortSignal.timeout(12000),
    });
    const parsed = await res.json().catch(() => null);
    if (parsed) {
      try { fs.appendFileSync('D:/Vivaldi-AI-Chat/bridge-debug.log', new Date().toISOString() + ' [reach-gate] keys=' + Object.keys(parsed).join(',') + '\n'); } catch (e) {}
      const email = String((parsed.email || (parsed.user && parsed.user.email) || (parsed.account && parsed.account.email) || '')).toLowerCase();
      ok = res.status === 200 && gateLists().emails.includes(email);
    }
  } catch (e) {}
  reachIdentityCache.set(token, { ok, until: Date.now() + 10 * 60 * 1000 });
  return ok;
}
async function mcpAuthOk(candidate) {
  if (!candidate) return false;
  if (store.bridgeToken && candidate === store.bridgeToken) return true;
  return validateReachIdentity(candidate);
}
function reachProxyToken(req, required = true) {
  const token = String(req.headers['x-reach-token'] || '').trim();
  if (required && !token) throw new Error('Missing REACH session token.');
  if (token) lastReachToken = token;
  return token;
}
async function probeReachChat(token, payload, timeoutMs = 30000) {
  const started = Date.now();
  try {
    const upstream = await fetch(`${REACH_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await upstream.text();
    let parsed;
    try { parsed = JSON.parse(text); } catch {}
    const error = parsed?.error;
    const content = parsed?.choices?.[0]?.message?.content;
    const isStream = (upstream.headers.get('content-type') || '').includes('text/event-stream');
    let streamSummary = '';
    if (isStream && text) {
      const lines = text.split(/\r?\n/).filter(line => line.startsWith('data:')).slice(0, 4);
      streamSummary = lines.join(' | ').slice(0, 300);
      const errorLine = text.split(/\r?\n/).find(line => line.includes('"error"'));
      if (errorLine) streamSummary = `ERROR-LINE: ${errorLine.slice(0, 300)}`;
    }
    return {
      ok: upstream.ok, status: upstream.status, ms: Date.now() - started,
      contentType: upstream.headers.get('content-type') || '',
      errorCode: error?.code || null, errorMessage: error?.message || null,
      contentPreview: typeof content === 'string' ? content.slice(0, 120) : null,
      streamPreview: streamSummary || null,
      rawPreview: !parsed ? text.slice(0, 200) : null,
    };
  } catch (error) {
    return { ok: false, status: 0, ms: Date.now() - started, errorCode: 'fetch_failed', errorMessage: String(error?.message || error) };
  }
}
async function runReachProbe(model) {
  if (!lastReachToken) return { error: 'No REACH token seen yet. Open the panel or send any REACH message first, then re-run the probe.' };
  const token = lastReachToken;
  const report = { account: null, models: null, probes: {} };
  try {
    const account = await fetch(`${REACH_ORIGIN}/v1/account`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
    const text = await account.text();
    let parsed;
    try { parsed = JSON.parse(text); } catch {}
    report.account = {
      status: account.status,
      activeSubscription: parsed?.access?.activeSubscription ?? null,
      allowance: parsed?.requestAllowance ?? null,
      rawPreview: !parsed ? text.slice(0, 200) : null,
    };
  } catch (error) {
    report.account = { status: 0, error: String(error?.message || error) };
  }
  try {
    const modelsRes = await fetch(`${REACH_ORIGIN}/v1/models`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
    const catalog = await modelsRes.json().catch(() => null);
    report.models = Array.isArray(catalog?.data) ? catalog.data.map(entry => ({ id: entry.id, access: entry.access ?? null, endpoint: entry.capabilities?.endpoint ?? null })) : `HTTP ${modelsRes.status}`;
  } catch (error) {
    report.models = `fetch failed: ${String(error?.message || error)}`;
  }
  const user = { role: 'user', content: 'Reply with the single word OK.' };
  const system = { role: 'system', content: 'You are REACH in the Vivaldi AI Panel. Be precise, warm, and stylishly concise. Use Markdown when it improves readability.' };
  report.probes.minimalNoStream = await probeReachChat(token, { model, messages: [user], stream: false });
  report.probes.withSystemNoStream = await probeReachChat(token, { model, messages: [system, user], stream: false });
  report.probes.minimalStream = await probeReachChat(token, { model, messages: [user], stream: true });
  report.probes.minimalStreamMaxTokens = await probeReachChat(token, { model, messages: [user], stream: true, max_tokens: 4096 });
  const alternatives = Array.isArray(report.models) ? report.models.filter(entry => entry.id !== model && (!entry.endpoint || entry.endpoint === '/v1/chat/completions')).slice(0, 2) : [];
  for (const alt of alternatives) {
    report.probes[`alt:${alt.id}`] = await probeReachChat(token, { model: alt.id, messages: [user], stream: true });
  }
  return report;
}
async function proxyReachAuth(req, res, action) {
  const body = await readBody(req);
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  let upstreamBody = JSON.stringify(body);
  if (action === 'logout') {
    headers.Authorization = `Bearer ${reachProxyToken(req)}`;
    upstreamBody = '{}';
  }
  const upstream = await fetch(`${REACH_ORIGIN}/v1/auth/${action}`, {
    method: 'POST', headers, body: upstreamBody, redirect: 'manual', signal: AbortSignal.timeout(15000),
  });
  const text = await upstream.text();
  res.writeHead(upstream.status, {
    'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(text);
}
async function proxyReachModels(req, res) {
  const upstream = await fetch(`${REACH_ORIGIN}/v1/models`, {
    headers: { Authorization: `Bearer ${reachProxyToken(req)}`, Accept: 'application/json' },
    redirect: 'manual', signal: AbortSignal.timeout(15000),
  });
  const text = await upstream.text();
  res.writeHead(upstream.status, {
    'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(text);
}
function retryableReachStatus(status) {
  return status === 408 || status === 429 || (status >= 500 && status < 600);
}
async function proxyReachChat(req, res) {
  const body = await readBody(req);
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.on('close', abort);
  const idempotencyKey = req.headers['idempotency-key'] || crypto.randomUUID();
  const retryDelays = [2000, 4000, 8000, 16000];
  try {
    let upstream;
    let lastError;
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      try {
        upstream = await fetch(`${REACH_ORIGIN}/v1/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${reachProxyToken(req)}`,
            'Idempotency-Key': idempotencyKey,
          },
          body: JSON.stringify(body),
          redirect: 'manual',
          signal: controller.signal,
        });
        if (!retryableReachStatus(upstream.status) || attempt === retryDelays.length) break;
        console.warn(`[reach] chat upstream HTTP ${upstream.status}; retrying (${attempt + 1}/${retryDelays.length})`);
        try { await upstream.body?.cancel(); } catch {}
        upstream = undefined;
      } catch (error) {
        if (controller.signal.aborted || attempt === retryDelays.length) throw error;
        lastError = error;
        console.warn(`[reach] chat upstream connection failure; retrying (${attempt + 1}/${retryDelays.length})`);
      }
      await new Promise(resolve => setTimeout(resolve, retryDelays[attempt]));
    }
    if (!upstream) throw lastError || new Error('The REACH request did not complete.');
    if (!upstream.ok) {
      const text = await upstream.text();
      let code = '';
      try { code = JSON.parse(text)?.error?.code || ''; } catch {}
      console.warn(`[reach] chat upstream failed: HTTP ${upstream.status}${code ? ` ${code}` : ''}`);
      res.writeHead(upstream.status, {
        'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(text);
      return;
    }
    console.log(`[reach] chat upstream connected: HTTP ${upstream.status} ${upstream.headers.get('content-type') || 'unknown-content-type'}`);
    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    if (upstream.body) {
      let scanBuffer = '';
      for await (const chunk of upstream.body) {
        res.write(Buffer.from(chunk));
        scanBuffer += Buffer.from(chunk).toString('utf8');
        const lines = scanBuffer.split(/\r?\n/);
        scanBuffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.startsWith('data:') && line.includes('"error"')) {
            console.warn(`[reach] stream error event: ${line.slice(0, 300)}`);
          }
        }
        if (scanBuffer.length > 8192) scanBuffer = scanBuffer.slice(-4096);
      }
    }
    res.end();
  } finally {
    res.off('close', abort);
  }
}
function providerStatus(provider) {
  const exe = executablePath(provider);
  const token = !!store[provider]?.accessToken;
  return { cli: !!exe, executable: exe, token, authStatus: flows[provider]?.status || (token ? 'connected' : 'idle'), authError: flows[provider]?.error || null };
}
// ---------- real-browser command channel ----------
// The panel extension long-polls /api/browser/poll; the MCP server (or any local
// client) queues work via /api/browser/cmd and awaits /api/browser/result. The
// extension executes with chrome.tabs/chrome.scripting inside the REAL browser —
// no --remote-debugging-port needed (ignored on default profiles since M136).
const browserQueue = [];          // pending commands for the extension
const browserWaiters = new Map(); // id -> {resolve, timer} callers awaiting results
const browserPollers = new Set(); // res objects held open by long-polling extensions
let browserCmdId = 0;
function browserPush(poller) {
  const cmd = browserQueue.shift();
  if (!cmd) return false;
  clearTimeout(poller.timer);
  if (!poller.res.headersSent) { sendJson(poller.res, 200, cmd); }
  return true;
}
function enqueueBrowserCommand(action, params) {
  const id = `b${++browserCmdId}`;
  const cmd = { id, action, params };
  browserQueue.push(cmd);
  for (const poller of browserPollers) { if (browserPush(poller)) browserPollers.delete(poller); }
  return id;
}
async function handleBrowserPoll(req, res) {
  await readBody(req);
  if (browserQueue.length) { sendJson(res, 200, browserQueue.shift()); return; }
  const poller = { res, timer: setTimeout(() => { browserPollers.delete(poller); if (!res.headersSent) sendJson(res, 200, { command: null }); }, 25000) };
  browserPollers.add(poller);
  res.on('close', () => { clearTimeout(poller.timer); browserPollers.delete(poller); });
}
async function handleBrowserResult(req, res) {
  const body = await readBody(req);
  const w = browserWaiters.get(body.id);
  if (w) { browserWaiters.delete(body.id); clearTimeout(w.timer); w.resolve(body); }
  sendJson(res, 200, { ok: true });
}
async function handleBrowserCommand(req, res) {
  const body = await readBody(req);
  if (!body.action) throw new Error('Missing browser action.');
  const id = enqueueBrowserCommand(body.action, body.params || {});
  const result = await new Promise(resolve => {
    const timer = setTimeout(() => { browserWaiters.delete(id); resolve({ timeout: true }); }, Number(body.timeoutMs) || 20000);
    browserWaiters.set(id, { resolve, timer });
  });
  if (result.timeout) { sendJson(res, 504, { error: 'panel_offline', message: 'The AI Panel extension did not answer — is the panel open in Vivaldi?' }); return; }
  sendJson(res, result.ok === false ? 502 : 200, result);
}
async function route(req, res) {
  const remote = req.socket.remoteAddress || '';
  const isLoop = /^(127\.|::1$|::ffff:127\.)/.test(remote);
  if (!isLoop) {
    try { fs.appendFileSync('D:/Vivaldi-AI-Chat/bridge-debug.log', new Date().toISOString() + ' [remote-req] ' + remote + ' ' + req.method + ' ' + String(req.url || '').replace(/token=[^&]*/i, 'token=REDACTED') + '\n'); } catch (e) {}
    const auth = req.headers.authorization || '';
    const remoteTok = new URL(req.url || '/', 'http://x').searchParams.get('token');
    const candidate = auth.startsWith('Bearer ') ? auth.slice(7).trim() : remoteTok;
    if (!(await mcpAuthOk(candidate))) {
      sendJson(res, 401, { error: 'Remote access requires Authorization: Bearer <bridgeToken>.' });
      return;
    }
  }
  const url = new URL(req.url || '/', `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const corsOk = applyCors(req, res);
  if (req.method === 'OPTIONS') {
    res.writeHead(corsOk ? 204 : 403);
    res.end();
    return;
  }
  if (!corsOk) {
    sendJson(res, 403, { error: 'Browser origins other than extensions are not allowed.' });
    return;
  }
  try {
    if (url.pathname === '/health' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, service: 'vivaldi-ai-panel-bridge', version: '0.1.0' });
      return;
    }
    if (url.pathname === '/api/open' && req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        try {
          const target = String(JSON.parse(body || '{}')?.url || '');
          if (!/^https?:\/\//i.test(target)) { sendJson(res, 400, { error: 'Only http/https URLs.' }); return; }
          const candidates = [
            process.env.VIVALDI_PATH,
            'C:\Program Files\Vivaldi\vivaldi.exe',
            'C:\Program Files (x86)\Vivaldi\vivaldi.exe',
            require('path').join(process.env.LOCALAPPDATA || '', 'Vivaldi', 'Application', 'vivaldi.exe'),
            require('path').join(process.env.LOCALAPPDATA || '', 'Vivaldi', 'vivaldi.exe'),
          ].filter(Boolean);
          const { execFile } = require('child_process');
          const fsx = require('fs');
          const bin = candidates.find(p => { try { return fsx.existsSync(p); } catch { return false; } });
          if (!bin) { sendJson(res, 500, { error: 'Vivaldi binary not found.' }); return; }
          execFile(bin, [target], { windowsHide: true }, () => {});
          sendJson(res, 200, { ok: true });
        } catch (e) { sendJson(res, 500, { error: String(e) }); }
      });
      return;
    }
    if (url.pathname === '/api/mail/recent' && req.method === 'GET') {
      try {
        const mailer = require('./mail.cjs');
        const n = Math.min(parseInt(url.searchParams.get('n') || '8', 10) || 8, 30);
        sendJson(res, 200, { ok: true, mails: mailer.recentMails(n) });
      } catch (e) { sendJson(res, 500, { error: String(e) }); }
      return;
    }
    if (url.pathname === '/api/mail/search' && req.method === 'GET') {
      try {
        const mailer = require('./mail.cjs');
        const q = url.searchParams.get('q') || '';
        sendJson(res, 200, { ok: true, mails: mailer.searchMails(q, 10) });
      } catch (e) { sendJson(res, 500, { error: String(e) }); }
      return;
    }
    if (url.pathname === '/api/nav/enqueue' && req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        try {
          const cmd = JSON.parse(body || '{}');
          if (cmd.url && !String(cmd.url).startsWith('http')) { sendJson(res, 400, { error: 'Only http/https.' }); return; }
          globalNavQueue.push({ ...cmd, id: Date.now() });
          if (globalNavQueue.length > 20) globalNavQueue.splice(0, globalNavQueue.length - 20);
          for (const waiter of navWaiters.splice(0)) waiter();
          sendJson(res, 200, { ok: true, queued: globalNavQueue.length });
        } catch (e) { sendJson(res, 500, { error: String(e) }); }
      });
      return;
    }
    if (url.pathname === '/api/nav/poll' && req.method === 'GET') {
      if (globalNavQueue.length) {
        const cmds = globalNavQueue.splice(0);
        sendJson(res, 200, { ok: true, commands: cmds });
        return;
      }
      const done = () => {
        if (res.writableEnded) return;
        const cmds = globalNavQueue.splice(0);
        sendJson(res, 200, { ok: true, commands: cmds });
      };
      navWaiters.push(done);
      req.on('close', () => {
        const i = navWaiters.indexOf(done);
        if (i >= 0) navWaiters.splice(i, 1);
      });
      setTimeout(() => {
        const i = navWaiters.indexOf(done);
        if (i >= 0) { navWaiters.splice(i, 1); if (!res.writableEnded) sendJson(res, 200, { ok: true, commands: [] }); }
      }, 25000);
      return;
    }
    if (url.pathname === '/api/debuglog' && req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 8192) req.destroy(); });
      req.on('end', () => {
        try {
          require('fs').appendFileSync('D:/Vivaldi-AI-Chat/bridge-debug.log', new Date().toISOString() + ' ' + body + '\n');
          sendJson(res, 200, { ok: true });
        } catch (e) { sendJson(res, 500, { error: String(e) }); }
      });
      return;
    }
    if (url.pathname === '/api/mail/config' && req.method === 'GET') {
      const mc = store.mailConfig || {};
      sendJson(res, 200, { ok: true, config: { host: mc.host || '', port: mc.port || 465, user: mc.user || '', from: mc.from || '', hasPassword: !!mc.pass } });
      return;
    }
    if (url.pathname === '/api/mail/config' && req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 8192) req.destroy(); });
      req.on('end', () => {
        try {
          const incoming = JSON.parse(body || '{}');
          const mc = store.mailConfig || {};
          if (typeof incoming.host === 'string') mc.host = incoming.host.trim();
          if (incoming.port) mc.port = Number(incoming.port) || 465;
          if (typeof incoming.user === 'string') mc.user = incoming.user.trim();
          if (typeof incoming.from === 'string') mc.from = incoming.from.trim();
          if (typeof incoming.pass === 'string' && incoming.pass) mc.pass = incoming.pass.trim();
          store.mailConfig = mc;
          persist();
          sendJson(res, 200, { ok: true, hasPassword: !!mc.pass });
        } catch (e) { sendJson(res, 500, { error: String(e) }); }
      });
      return;
    }
    if (url.pathname === '/api/mail/verify' && req.method === 'GET') {
      (async () => {
        try {
          if (!store.mailConfig || !store.mailConfig.pass) { sendJson(res, 200, { ok: false, error: 'Not configured yet.' }); return; }
          const sender = require('./mail-send.cjs');
          sendJson(res, 200, await sender.verifyMail(store.mailConfig));
        } catch (e) { sendJson(res, 200, { ok: false, error: String(e && e.message ? e.message : e) }); }
      })();
      return;
    }
    if (url.pathname === '/api/mail/send' && req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 512 * 1024) req.destroy(); });
      req.on('end', async () => {
        try {
          const message = JSON.parse(body || '{}');
          if (!message.to || !/^\S+@\S+\.\S+$/.test(String(message.to))) { sendJson(res, 400, { error: 'A valid recipient is required.' }); return; }
          if (!store.mailConfig || !store.mailConfig.pass) { sendJson(res, 400, { error: 'Email is not configured yet — open the panel settings and add your SMTP details.' }); return; }
          const sender = require('./mail-send.cjs');
          const result = await sender.sendMail(store.mailConfig, message);
          sendJson(res, 200, { ok: true, messageId: result.messageId });
        } catch (e) { sendJson(res, 500, { error: String(e && e.message ? e.message : e) }); }
      });
      return;
    }
    if (url.pathname === '/api/nav/result' && req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 2000000) req.destroy(); });
      req.on('end', () => {
        try {
          const report = JSON.parse(body || '{}');
          const waiter = navResults.get(report.id);
          if (waiter) { navResults.delete(report.id); waiter(report); }
          sendJson(res, 200, { ok: true });
        } catch (e) { sendJson(res, 500, { error: String(e) }); }
      });
      return;
    }
    if (url.pathname === '/api/mcp/gate' && (req.method === 'GET' || req.method === 'POST')) {
      const auth = req.headers.authorization || '';
      if (!store.bridgeToken || auth !== 'Bearer ' + store.bridgeToken) {
        sendJson(res, 401, { error: 'Gate management requires the device bridge token.' });
        return;
      }
      if (req.method === 'GET') {
        const lists = gateLists();
        sendJson(res, 200, { allowedEmails: lists.emails, allowedKeyHashes: lists.keyHashes });
        return;
      }
      let body = '';
      req.on('data', c => { body += c; if (body.length > 100000) req.destroy(); });
      req.on('end', () => {
        try {
          const spec = JSON.parse(body || '{}');
          const lists = gateLists();
          if (spec.addEmail) {
            const e = String(spec.addEmail).toLowerCase().trim();
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { sendJson(res, 400, { error: 'Not a valid email.' }); return; }
            if (!lists.emails.includes(e)) lists.emails.push(e);
          }
          if (spec.removeEmail) {
            const e = String(spec.removeEmail).toLowerCase().trim();
            if (e === 'falabellamichael@gmail.com') { sendJson(res, 400, { error: 'The owner email cannot be removed.' }); return; }
            store.mcpAllowedEmails = lists.emails.filter(x => x !== e);
          }
          if (spec.addKey) {
            const k = String(spec.addKey).trim();
            if (!k.startsWith('rch_key_')) { sendJson(res, 400, { error: 'Not a REACH key.' }); return; }
            const h = require('crypto').createHash('sha256').update(k).digest('hex');
            if (!lists.keyHashes.includes(h)) lists.keyHashes.push(h);
          }
          if (spec.removeKeyHash) {
            store.mcpAllowedKeyHashes = lists.keyHashes.filter(x => x !== String(spec.removeKeyHash));
          }
          persist();
          reachIdentityCache.clear();
          const after = gateLists();
          sendJson(res, 200, { ok: true, allowedEmails: after.emails, allowedKeyHashes: after.keyHashes });
        } catch (e) { sendJson(res, 500, { error: String(e && e.message ? e.message : e) }); }
      });
      return;
    }
    if (url.pathname === '/api/mcp' && req.method === 'POST') {
      const auth = req.headers.authorization || '';
      const qtok = url.searchParams.get('token');
      const candidate = auth.startsWith('Bearer ') ? auth.slice(7).trim() : qtok;
      if (!(await mcpAuthOk(candidate))) {
        sendJson(res, 401, { error: 'MCP requires Authorization: Bearer <bridgeToken>.' });
        return;
      }
      let body = '';
      req.on('data', c => { body += c; if (body.length > 1024 * 1024) req.destroy(); });
      req.on('end', async () => {
        try {
          const rpc = JSON.parse(body || '{}');
          try { fs.appendFileSync('D:/Vivaldi-AI-Chat/bridge-debug.log', new Date().toISOString() + ' [mcp] ' + remote + ' ' + (rpc.method || '?') + (rpc.params && rpc.params.name ? ' ' + rpc.params.name : '') + '\n'); } catch (e) {}
          const mcp = require('./mcp.cjs');
          const ctx = { queueCommand: mcpQueueCommand, mailer: require('./mail.cjs'), sender: require('./mail-send.cjs'), edge: require('./edge.cjs'), store };
          const reply = await mcp.handleRpc(rpc, ctx);
          if (reply === null) { res.writeHead(202).end(); return; }
          sendJson(res, 200, reply);
        } catch (e) { sendJson(res, 400, { error: String(e && e.message ? e.message : e) }); }
      });
      return;
    }
    if (url.pathname === '/api/pair' && req.method === 'POST') {
      if (req.headers['x-vivaldi-ai-panel'] !== 'pair') {
        sendJson(res, 403, { error: 'Invalid pairing request.' });
        return;
      }
      const origin = req.headers.origin || null;
      if (store.pairedOrigin && origin && origin !== store.pairedOrigin) {
        sendJson(res, 403, { error: 'This bridge is already paired with a different extension origin.' });
        return;
      }
      if (!store.pairedOrigin && origin) {
        store.pairedOrigin = origin;
        persist();
      }
      sendJson(res, 200, { token: store.bridgeToken, service: 'vivaldi-ai-panel-bridge' });
      return;
    }
    if (!authorized(req)) {
      sendJson(res, 401, { error: 'Missing or invalid bridge pairing token.' });
      return;
    }
    if (url.pathname === '/api/provider-status' && req.method === 'GET') {
      sendJson(res, 200, { online: true, providers: { codex: providerStatus('codex'), devin: providerStatus('devin') } });
      return;
    }
    if (url.pathname === '/api/browser/poll' && req.method === 'POST') {
      await handleBrowserPoll(req, res);
      return;
    }
    if (url.pathname === '/api/browser/result' && req.method === 'POST') {
      await handleBrowserResult(req, res);
      return;
    }
    if (url.pathname === '/api/browser/cmd' && req.method === 'POST') {
      await handleBrowserCommand(req, res);
      return;
    }
    if (url.pathname === '/api/browser/status' && req.method === 'GET') {
      sendJson(res, 200, { pollers: browserPollers.size, queued: browserQueue.length, pending: browserWaiters.size });
      return;
    }
    if (url.pathname.startsWith('/api/reach/auth/') && req.method === 'POST') {
      const action = url.pathname.split('/').pop();
      if (!['start', 'exchange', 'logout'].includes(action)) throw new Error('Invalid REACH authentication action.');
      await proxyReachAuth(req, res, action);
      return;
    }
    if (url.pathname === '/api/reach/models' && req.method === 'GET') {
      await proxyReachModels(req, res);
      return;
    }
    if (url.pathname === '/api/reach/chat' && req.method === 'POST') {
      await proxyReachChat(req, res);
      return;
    }
    if (url.pathname === '/api/reach/rawproxy' && req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 100000) req.destroy(); });
      req.on('end', async () => {
        try {
          const spec = JSON.parse(body || '{}');
          if (!lastReachToken) { sendJson(res, 400, { error: 'No REACH token in memory.' }); return; }
          const upstream = await fetch(REACH_ORIGIN + String(spec.path || ''), {
            method: spec.method || 'GET',
            headers: { Authorization: 'Bearer ' + lastReachToken, Accept: 'application/json', 'Content-Type': 'application/json' },
            body: spec.payload ? JSON.stringify(spec.payload) : undefined,
            redirect: 'manual', signal: AbortSignal.timeout(15000),
          });
          const text = await upstream.text();
          sendJson(res, 200, { status: upstream.status, body: text.slice(0, 4000) });
        } catch (e) { sendJson(res, 500, { error: String(e && e.message ? e.message : e) }); }
      });
      return;
    }
    if (url.pathname === '/api/reach/probe' && req.method === 'POST') {
      const body = await readBody(req).catch(() => ({}));
      const report = await runReachProbe(typeof body.model === 'string' && body.model ? body.model : 'deepseek-v4.1-flash');
      sendJson(res, 200, report);
      return;
    }
    if (url.pathname === '/api/models' && req.method === 'GET') {
      const provider = url.searchParams.get('provider');
      if (!['codex', 'devin'].includes(provider)) throw new Error('provider must be codex or devin');
      sendJson(res, 200, await modelCatalog(provider));
      return;
    }
    if (url.pathname === '/api/auth/start' && req.method === 'POST') {
      const body = await readBody(req);
      const provider = body.provider;
      if (!['codex', 'devin'].includes(provider)) throw new Error('provider must be codex or devin');
      const flow = await startAuth(provider);
      sendJson(res, 200, { status: flow.status, authUrl: flow.authUrl, startedAt: flow.startedAt });
      return;
    }
    if (url.pathname === '/api/auth/status' && req.method === 'GET') {
      const provider = url.searchParams.get('provider');
      if (!['codex', 'devin'].includes(provider)) throw new Error('provider must be codex or devin');
      const flow = flows[provider];
      sendJson(res, 200, { status: flow?.status || (store[provider]?.accessToken ? 'connected' : 'idle'), error: flow?.error || null, token: !!store[provider]?.accessToken });
      return;
    }
    if (url.pathname === '/api/auth/signout' && req.method === 'POST') {
      const body = await readBody(req);
      const provider = body.provider;
      if (!['codex', 'devin'].includes(provider)) throw new Error('provider must be codex or devin');
      delete store[provider];
      flows[provider] = null;
      persist();
      sendJson(res, 200, { ok: true });
      return;
    }
    if (url.pathname === '/api/chat' && req.method === 'POST') {
      const body = await readBody(req);
      await handleChat(req, res, body);
      return;
    }
    sendJson(res, 404, { error: 'Not found' });
  } catch (error) {
    if (!res.headersSent) sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
    else {
      try { res.write(`${JSON.stringify({ type: 'error', message: error instanceof Error ? error.message : String(error) })}\n`); } catch {}
      try { res.end(); } catch {}
    }
  }
}
const server = http.createServer((req, res) => {
  void route(req, res).catch(error => {
    if (!res.headersSent) sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
    else try { res.end(); } catch {}
  });
});
server.listen(PORT, HOST, () => {
  console.log(`Vivaldi AI Panel bridge listening at http://${HOST}:${PORT}`);
  console.log(`Credential store: ${STORE_FILE}`);
  console.log('Pair from the extension settings, then sign in Codex or Devin.');
});
