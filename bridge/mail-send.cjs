'use strict';
// SMTP sending via nodemailer. Config lives in the bridge credential store.
const nodemailer = require('nodemailer');

function transportOptions(cfg, secure) {
  const port = Number(cfg.port) || 465;
  const loopback = /^127.|^localhost$|^::1$/.test(cfg.host || '');
  return {
    host: cfg.host,
    port,
    secure,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 7000,
    greetingTimeout: 7000,
    socketTimeout: 12000,
    // local relays (Proton Bridge etc.) use self-signed certs
    tls: loopback ? { rejectUnauthorized: false } : undefined,
  };
}

let cachedSecure = null;
function makeTransporter(cfg, secure) {
  if (!cfg || !cfg.host || !cfg.user || !cfg.pass) {
    throw new Error('Email is not configured yet — open the panel settings and add your SMTP details.');
  }
  return nodemailer.createTransport(transportOptions(cfg, secure));
}

async function sendMail(cfg, message) {
  const port = Number(cfg.port) || 465;
  const from = cfg.from || cfg.user;
  const mail = {
    from,
    to: message.to,
    subject: message.subject || '',
    text: message.body || '',
  };
  if (message.inReplyTo) {
    mail.inReplyTo = message.inReplyTo;
    if (message.references) mail.references = message.references;
  }
  const primarySecure = cachedSecure !== null ? cachedSecure : port === 465;
  try {
    const out = await makeTransporter(cfg, primarySecure).sendMail(mail);
    cachedSecure = primarySecure;
    return out;
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    // plaintext-first failure against an implicit-TLS relay (e.g. Proton Bridge on 1025): retry secure
    if (!primarySecure && /greeting|timed? ?out|ECONNRESET|ECONNREFUSED|socket/i.test(msg)) {
      cachedSecure = true;
      return await makeTransporter(cfg, true).sendMail(mail);
    }
    throw err;
  }
}

async function verifyMail(cfg) {
  const port = Number(cfg.port) || 465;
  const primarySecure = cachedSecure !== null ? cachedSecure : port === 465;
  try {
    await makeTransporter(cfg, primarySecure).verify();
    cachedSecure = primarySecure;
    return { ok: true, mode: primarySecure ? 'implicit-tls' : 'starttls/plain' };
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    if (!primarySecure && /greeting|timed? ?out|ECONNRESET|ECONNREFUSED|socket/i.test(msg)) {
      try {
        await makeTransporter(cfg, true).verify();
        cachedSecure = true;
        return { ok: true, mode: 'implicit-tls (fallback)' };
      } catch (err2) {
        return { ok: false, error: String(err2 && err2.message ? err2.message : err2) };
      }
    }
    return { ok: false, error: msg };
  }
}

module.exports = { sendMail, verifyMail };
