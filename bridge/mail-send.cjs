'use strict';
// SMTP sending via nodemailer. Config lives in the bridge credential store.
const nodemailer = require('nodemailer');

function transporterFor(cfg) {
  if (!cfg || !cfg.host || !cfg.user || !cfg.pass) {
    throw new Error('Email is not configured yet — open the panel settings and add your SMTP details.');
  }
  const port = Number(cfg.port) || 465;
  return nodemailer.createTransport({
    host: cfg.host,
    port,
    secure: port === 465,
    auth: { user: cfg.user, pass: cfg.pass },
  });
}

async function sendMail(cfg, message) {
  const transporter = transporterFor(cfg);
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
  const info = await transporter.sendMail(mail);
  return { messageId: info.messageId, accepted: info.accepted };
}

module.exports = { sendMail };
