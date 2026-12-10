'use strict';
// Minimal MCP (JSON-RPC over HTTP) server exposing Vivaldi control to mobile clients.
const TOOLS = [
  {
    name: 'vivaldi_list_tabs',
    description: 'List all open tabs in the focused Vivaldi window.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'vivaldi_open_tab',
    description: 'Open a URL in a new Vivaldi tab.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'vivaldi_navigate',
    description: 'Navigate the current active Vivaldi tab to a URL.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'vivaldi_switch_tab',
    description: 'Switch to an existing tab whose title or URL contains the given text.',
    inputSchema: { type: 'object', properties: { match: { type: 'string' } }, required: ['match'] },
  },
  {
    name: 'vivaldi_read_page',
    description: 'Read the title, URL and visible text of the current active tab.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'vivaldi_mail_recent',
    description: 'Read the most recent emails from Vivaldi Mail.',
    inputSchema: { type: 'object', properties: { n: { type: 'number', description: 'How many, max 20' } } },
  },
  {
    name: 'vivaldi_mail_search',
    description: 'Search the Vivaldi Mail archive by keyword.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  {
    name: 'vivaldi_mail_send',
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
