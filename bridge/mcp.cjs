'use strict';
// Minimal MCP (JSON-RPC over HTTP) server exposing Vivaldi control to mobile clients.
const TOOLS = [
  {
    name: 'vivaldi_list_tabs',
    annotations: { readOnlyHint: true, destructiveHint: false },
    description: 'List all open tabs in the focused Vivaldi window.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'vivaldi_open_tab',
    annotations: { readOnlyHint: false, destructiveHint: false },
    description: 'Open a URL in a new Vivaldi tab.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'vivaldi_navigate',
    annotations: { readOnlyHint: false, destructiveHint: false },
    description: 'Navigate the current active Vivaldi tab to a URL.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'vivaldi_switch_tab',
    annotations: { readOnlyHint: false, destructiveHint: false },
    description: 'Switch to an existing tab whose title or URL contains the given text.',
    inputSchema: { type: 'object', properties: { match: { type: 'string' } }, required: ['match'] },
  },
  {
    name: 'vivaldi_read_page',
    annotations: { readOnlyHint: true, destructiveHint: false },
    description: 'Read the title, URL and visible text of the current active tab.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'vivaldi_mail_recent',
    annotations: { readOnlyHint: true, destructiveHint: false },
    description: 'Read the most recent emails from Vivaldi Mail.',
    inputSchema: { type: 'object', properties: { n: { type: 'number', description: 'How many, max 20' } } },
  },
  {
    name: 'vivaldi_mail_search',
    annotations: { readOnlyHint: true, destructiveHint: false },
    description: 'Search the Vivaldi Mail archive by keyword.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  {
    name: 'edge_list_tabs',
    annotations: { readOnlyHint: true, destructiveHint: false },
    description: 'List all open tabs in the automation Edge browser on the PC.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'edge_open_tab',
    annotations: { readOnlyHint: false, destructiveHint: false },
    description: 'Open a URL in a new Edge tab (dedicated automation profile).',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'edge_navigate',
    annotations: { readOnlyHint: false, destructiveHint: false },
    description: 'Navigate the active Edge tab to a URL.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'edge_switch_tab',
    annotations: { readOnlyHint: false, destructiveHint: false },
    description: 'Bring an Edge tab to front whose title or URL contains the given text.',
    inputSchema: { type: 'object', properties: { match: { type: 'string' } }, required: ['match'] },
  },
  {
    name: 'edge_close_tab',
    annotations: { readOnlyHint: false, destructiveHint: true },
    description: 'Close an Edge tab whose title or URL contains the given text.',
    inputSchema: { type: 'object', properties: { match: { type: 'string' } }, required: ['match'] },
  },
  {
    name: 'edge_read_page',
    annotations: { readOnlyHint: true, destructiveHint: false },
    description: 'Read the title, URL and visible text of the active Edge tab.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'edge_screenshot',
    annotations: { readOnlyHint: true, destructiveHint: false },
    description: 'Capture a JPEG screenshot of the active Edge tab. Returns an image.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'mobile_list_tabs',
    annotations: { readOnlyHint: true, destructiveHint: false },
    description: 'List all open tabs in the connected phone (Vivaldi/Edge/Chrome) (via adb debugging).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'mobile_open_tab',
    annotations: { readOnlyHint: false, destructiveHint: false },
    description: 'Open a URL in a new tab in the phone\'s Edge browser.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'mobile_navigate',
    annotations: { readOnlyHint: false, destructiveHint: false },
    description: 'Navigate the phone browser\'s active tab to a URL.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'mobile_switch_tab',
    annotations: { readOnlyHint: false, destructiveHint: false },
    description: 'Bring a phone browser tab to front whose title or URL contains the given text.',
    inputSchema: { type: 'object', properties: { match: { type: 'string' } }, required: ['match'] },
  },
  {
    name: 'mobile_close_tab',
    annotations: { readOnlyHint: false, destructiveHint: true },
    description: 'Close a phone browser tab whose title or URL contains the given text.',
    inputSchema: { type: 'object', properties: { match: { type: 'string' } }, required: ['match'] },
  },
  {
    name: 'mobile_read_page',
    annotations: { readOnlyHint: true, destructiveHint: false },
    description: 'Read the title, URL and visible text of the phone browser\'s active tab.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'mobile_screenshot',
    annotations: { readOnlyHint: true, destructiveHint: false },
    description: 'Capture a JPEG screenshot of the phone browser\'s active tab. Returns an image.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'vivaldi_mail_send',
    annotations: { readOnlyHint: false, destructiveHint: true },
    description: 'Send an email via the configured SMTP account. Use only when the user explicitly asks to send.',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string' },
        subject: { type: 'string' },
        body: { type: 'string' },
      },
      required: ['to', 'subject', 'body'],
    },
  },
];

function ok(text) {
  return { content: [{ type: 'text', text: typeof text === 'string' ? text : JSON.stringify(text, null, 2) }] };
}

async function callTool(name, args, ctx) {
  const { queueCommand, mailer, sender, store } = ctx;
  switch (name) {
    case 'vivaldi_list_tabs':
      return ok(await queueCommand({ action: 'list_tabs' }));
    case 'vivaldi_open_tab':
      if (!args.url || !/^https?:\/\//i.test(args.url)) return ok('Only http/https URLs can be opened.');
      return ok(await queueCommand({ action: 'open', url: args.url }));
    case 'vivaldi_navigate':
      if (!args.url || !/^https?:\/\//i.test(args.url)) return ok('Only http/https URLs can be used.');
      return ok(await queueCommand({ action: 'navigate', url: args.url }));
    case 'vivaldi_switch_tab':
      return ok(await queueCommand({ action: 'switch', match: String(args.match || '') }));
    case 'vivaldi_read_page':
      return ok(await queueCommand({ action: 'read_page' }));
    case 'edge_list_tabs':
      return ok(await ctx.edge.listTabs());
    case 'edge_open_tab':
      if (!args.url || !/^https?:\/\//i.test(args.url)) return ok('Only http/https URLs can be opened.');
      return ok(await ctx.edge.openTab(args.url));
    case 'edge_navigate':
      if (!args.url || !/^https?:\/\//i.test(args.url)) return ok('Only http/https URLs can be used.');
      return ok(await ctx.edge.navigate(args.url));
    case 'edge_switch_tab':
      return ok(await ctx.edge.activateTab(String(args.match || '')));
    case 'edge_close_tab':
      return ok(await ctx.edge.closeTab(String(args.match || '')));
    case 'edge_read_page':
      return ok(await ctx.edge.readPage());
    case 'edge_screenshot': {
      const data = await ctx.edge.screenshot();
      return data ? { content: [{ type: 'image', data, mimeType: 'image/jpeg' }] } : ok('Screenshot failed.');
    }
    case 'mobile_list_tabs':
      return ok(await ctx.edge.mobile.listTabs());
    case 'mobile_open_tab':
      if (!args.url || !/^https?:\/\//i.test(args.url)) return ok('Only http/https URLs can be opened.');
      return ok(await ctx.edge.mobile.openTab(args.url));
    case 'mobile_navigate':
      if (!args.url || !/^https?:\/\//i.test(args.url)) return ok('Only http/https URLs can be used.');
      return ok(await ctx.edge.mobile.navigate(args.url));
    case 'mobile_switch_tab':
      return ok(await ctx.edge.mobile.activateTab(String(args.match || '')));
    case 'mobile_close_tab':
      return ok(await ctx.edge.mobile.closeTab(String(args.match || '')));
    case 'mobile_read_page':
      return ok(await ctx.edge.mobile.readPage());
    case 'mobile_screenshot': {
      const data = await ctx.edge.mobile.screenshot();
      return data ? { content: [{ type: 'image', data, mimeType: 'image/jpeg' }] } : ok('Screenshot failed.');
    }
    case 'vivaldi_mail_recent': {
      const n = Math.min(Number(args.n) || 8, 20);
      return ok(mailer.recentMails(n));
    }
    case 'vivaldi_mail_search':
      return ok(mailer.searchMails(String(args.query || ''), 10));
    case 'vivaldi_mail_send': {
      if (!store.mailConfig || !store.mailConfig.pass) return ok('Email is not configured in the bridge.');
      const result = await sender.sendMail(store.mailConfig, args);
      return ok({ sent: true, messageId: result.messageId, accepted: result.accepted });
    }
    default:
      return { content: [{ type: 'text', text: 'Unknown tool: ' + name }], isError: true };
  }
}

async function handleRpc(message, ctx) {
  const { id, method, params } = message;
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params && params.protocolVersion ? params.protocolVersion : '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'vivaldi-ai-panel-bridge', version: '0.1.0' },
      },
    };
  }
  if (method === 'notifications/initialized' || method === 'ping') {
    return id === undefined ? null : { jsonrpc: '2.0', id, result: {} };
  }
  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  }
  if (method === 'tools/call') {
    try {
      const result = await callTool(params.name, params.arguments || {}, ctx);
      return { jsonrpc: '2.0', id, result };
    } catch (e) {
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: String(e && e.message ? e.message : e) }], isError: true } };
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } };
}

module.exports = { handleRpc, TOOLS };
