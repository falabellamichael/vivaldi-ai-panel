'use strict';
// Vivaldi Mail access — reads .eml files straight from the profile storage.
const fs = require('fs');
const path = require('path');

const MAILROOT = path.join(process.env.LOCALAPPDATA || '', 'Vivaldi', 'User Data', 'Default', 'Mail');

function decodeMimeWord(s) {
  return String(s || '').replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (whole, cs, enc, txt) => {
    try {
      if (/b/i.test(enc)) return Buffer.from(txt, 'base64').toString('utf8');
      return txt.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
    } catch {
      return whole;
    }
  });
}

function stripHtml(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ');
}

function decodePart(partHead, partBody) {
  const encMatch = partHead.match(/content-transfer-encoding:\s*(\S+)/i);
  const enc = encMatch ? encMatch[1].toLowerCase() : '';
  if (enc === 'base64') {
    try { return Buffer.from(partBody.replace(/\s+/g, ''), 'base64').toString('utf8'); } catch { return ''; }
  }
  if (enc === 'quoted-printable') {
    return partBody.replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
  }
  return partBody;
}

function parseEml(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const splitAt = text.search(/\r?\n\r?\n/);
  const headText = splitAt > 0 ? text.slice(0, splitAt) : text.slice(0, 4000);
  const heads = {};
  let cur = null;
  for (const line of headText.split(/\r?\n/)) {
    if (/^\s/.test(line) && cur) heads[cur] += ' ' + line.trim();
    else {
      const m = line.match(/^([A-Za-z-]+):\s*(.*)$/);
      if (m) { cur = m[1].toLowerCase(); heads[cur] = m[2].trim(); }
    }
  }
  const subject = decodeMimeWord(heads.subject || '(no subject)');
  const from = decodeMimeWord(heads.from || 'unknown');
  const to = decodeMimeWord(heads.to || '');
  const date = heads.date || '';
  const bodyRaw = splitAt > 0 ? text.slice(splitAt + 2) : '';
  const ct = heads['content-type'] || '';
  const boundaryMatch = ct.match(/boundary="?([^";]+)"?/i);
  let bodyText = '';
  if (boundaryMatch) {
    const parts = bodyRaw.split('--' + boundaryMatch[1]);
    for (const part of parts) {
      if (!/content-type:\s*text\/plain/i.test(part)) continue;
      const ps = part.search(/\r?\n\r?\n/);
      if (ps < 0) continue;
      bodyText = decodePart(part.slice(0, ps), part.slice(ps + 2));
      break;
    }
    if (!bodyText) {
      for (const part of parts) {
        if (!/content-type:\s*text\/html/i.test(part)) continue;
        const ps = part.search(/\r?\n\r?\n/);
        if (ps < 0) continue;
        bodyText = stripHtml(decodePart(part.slice(0, ps), part.slice(ps + 2)));
        break;
      }
    }
  } else {
    bodyText = decodePart(headText, bodyRaw);
    if (/text\/html/i.test(ct)) bodyText = stripHtml(bodyText);
  }
  return {
    subject,
    from,
    to,
    date,
    body: bodyText.replace(/\s+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1500),
  };
}

function collectEmlFiles(limit) {
  const out = [];
  function walk(dir, depth) {
    if (depth > 5 || out.length >= limit * 60) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (/\.eml$/i.test(e.name)) {
        try { out.push({ path: p, mtime: fs.statSync(p).mtimeMs }); } catch { /* skip */ }
      }
    }
  }
  walk(MAILROOT, 0);
  out.sort((a, b) => b.mtime - a.mtime);
  return out.slice(0, limit);
}

function recentMails(n) {
  return collectEmlFiles(Math.max(n * 3, 40))
    .map(f => {
      const parsed = parseEml(f.path);
      return parsed ? { ...parsed, file: f.path, mtime: f.mtime } : null;
    })
    .filter(Boolean)
    .slice(0, n);
}

function searchMails(query, n) {
  const needle = String(query || '').toLowerCase();
  if (!needle) return [];
  const hits = [];
  for (const f of collectEmlFiles(400)) {
    const parsed = parseEml(f.path);
    if (!parsed) continue;
    const hay = (parsed.subject + ' ' + parsed.from + ' ' + parsed.body).toLowerCase();
    if (hay.includes(needle)) hits.push({ ...parsed, file: f.path, mtime: f.mtime });
    if (hits.length >= n) break;
  }
  return hits;
}

module.exports = { recentMails, searchMails, MAILROOT };
