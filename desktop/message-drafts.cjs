'use strict';

const MAX_SUBJECT_LENGTH = 120;
const MAX_BODY_LENGTH = 1000;
const MAX_URL_LENGTH = 2000;
const EMAIL_USAGE = 'To prepare one Gmail draft, say: draft email to name@example.com subject Your subject message Your message.';
const WHATSAPP_USAGE = 'To prepare one WhatsApp draft, say: draft WhatsApp to +911234567890 message Your message. Include the country code.';
const BODY_DISALLOWED = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const SUBJECT_DISALLOWED = /[\x00-\x1f\x7f]/;

function isSingleEmail(address) {
  if (address.length > 254) return false;
  const [local, domain, extra] = address.split('@');
  if (extra !== undefined || !domain || !local || local.length > 64) return false;
  if (!/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(local)) return false;
  const labels = domain.split('.');
  return labels.length >= 2
    && /^[A-Za-z]{2,63}$/.test(labels.at(-1))
    && labels.every(label => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label));
}

function parsePhone(raw) {
  // Require an explicit country code; never infer a country or resolve a name.
  if (!/^\+[\d ().-]+$/.test(raw)) return null;
  if (/[()]/.test(raw.replace(/\(\d+\)/g, ''))) return null;
  const digits = raw.replace(/[^\d]/g, '');
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

function validateBody(raw) {
  const body = raw.replace(/\r\n?/g, '\n').trim();
  return body && body.length <= MAX_BODY_LENGTH && !BODY_DISALLOWED.test(body) ? body : null;
}

function compose(url, service, recipient) {
  const href = url.href;
  if (href.length > MAX_URL_LENGTH) {
    return { message: 'This draft is too long to open safely in the browser. Shorten the subject or message and try again.' };
  }
  return {
    message: `I can open an unsent ${service} draft after you confirm. Review it and send it yourself.`,
    action: { type: 'openUrl', url: href, label: `Open ${service} draft for ${recipient}` },
  };
}

function parseMessageDraft(input) {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  const intent = text.match(/^draft\s+(?:(?:an?|a)\s+)?(email|whatsapp)\b/i);
  if (!intent) return null;
  if (intent[1].toLowerCase() === 'email') {
    const match = text.match(/^draft\s+(?:(?:an?|a)\s+)?email\s+to\s+(\S+)\s+subject\s+(.+?)\s+message\s+([\s\S]+)$/i);
    if (!match || !isSingleEmail(match[1])) return { message: EMAIL_USAGE };
    const [ , recipient, subjectText, bodyText] = match;
    const subject = subjectText.trim();
    if (!subject || subject.length > MAX_SUBJECT_LENGTH || SUBJECT_DISALLOWED.test(subjectText)) {
      return { message: 'Use a single-line email subject of 1–120 characters.' };
    }
    const body = validateBody(bodyText);
    if (!body) return { message: 'Use a message of 1–1,000 characters without control characters.' };
    const url = new URL('https://mail.google.com/mail/');
    url.search = new URLSearchParams({ view: 'cm', fs: '1', to: recipient, su: subject, body }).toString();
    return compose(url, 'Gmail', recipient);
  }
  const match = text.match(/^draft\s+(?:a\s+)?whatsapp\s+to\s+(.+?)\s+message\s+([\s\S]+)$/i);
  const number = match && parsePhone(match[1].trim());
  if (!number) return { message: WHATSAPP_USAGE };
  const body = validateBody(match[2]);
  if (!body) return { message: 'Use a message of 1–1,000 characters without control characters.' };
  const url = new URL(`https://wa.me/${number}`);
  url.search = new URLSearchParams({ text: body }).toString();
  return compose(url, 'WhatsApp', '+' + number);
}

module.exports = { parseMessageDraft };
