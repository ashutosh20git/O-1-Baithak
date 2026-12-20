// WhatsApp without a business account: messages the planner sends from their own WhatsApp
// (wa.me links), and chats they paste or export back into Baithak to be read as instructions.
import { translate } from './i18n-ui.mjs';
import { phoneDigits } from './portal.mjs';

const first = name => String(name || '').trim().split(/\s+/)[0] || '';

// "Your seat" for one guest, from the approved seating only.
export function seatText(lang, guest, wedding, seat, link) {
  return translate(lang, 'seatMessage', { name: first(guest.name), wedding, table: seat.table,
    chair: seat.chair || '—', link });
}

// One message for a whole family, sent to whoever in the family has a phone number.
// Each member keeps their own private link, so a reply still belongs to the right person.
export function familyText(lang, family, wedding, members, kind = 'invite') {
  const lines = members.map(m => '• ' + m.name + (kind === 'seat' && m.table ? ' – ' + m.table + (m.chair ? ', ' + translate(lang, 'chair') + ' ' + m.chair : '') : '') +
    (m.link ? ': ' + m.link : ''));
  return translate(lang, kind === 'seat' ? 'familySeatMessage' : 'familyMessage', { family, wedding }) + '\n' + lines.join('\n');
}

// The family member to message: the first one with a usable phone number.
export const familyContact = members => members.find(m => phoneDigits(m.phone));

// ---------------------------------------------------------------- reading chats

const INVISIBLE = /[‎‏‪-‮⁦-⁩﻿]/g;
const DATE = String.raw`\d{1,4}[./-]\d{1,2}[./-]\d{1,4}`;
const TIME = String.raw`\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:[\s  ]?[ap]\.?\s?m\.?)?`;
// Android export: "20/12/26, 7:15 pm - Riya: text". iPhone export: "[20/12/26, 7:15:03 PM] Riya: text".
// Copied messages: "[7:15 pm, 20/12/2026] Riya: text".
const LINE = [
  new RegExp(String.raw`^(${DATE}),?\s+(${TIME})\s+[-–]\s+([^:]{1,80}?):\s?(.*)$`, 'i'),
  new RegExp(String.raw`^\[(${DATE}),?\s+(${TIME})\]\s+([^:]{1,80}?):\s?(.*)$`, 'i'),
  new RegExp(String.raw`^\[(${TIME}),\s+(${DATE})\]\s+([^:]{1,80}?):\s?(.*)$`, 'i'),
];
// A timestamped line without "Name:" is a system notice (joined, added, changed the subject).
const NOTICE = [
  new RegExp(String.raw`^(${DATE}),?\s+(${TIME})\s+[-–]\s+`, 'i'),
  new RegExp(String.raw`^\[(${DATE}),?\s+(${TIME})\]\s+`, 'i'),
  new RegExp(String.raw`^\[(${TIME}),\s+(${DATE})\]\s+`, 'i'),
];
const SKIP = /^(<media omitted>|<attached: .*>|(image|video|audio|sticker|gif|document|contact card) omitted|this message was deleted|you deleted this message|null|missed (voice|video) call|.*end-to-end encrypted.*|<this message was edited>)$/i;

// Messages from a WhatsApp export or a copy-paste. Text without any WhatsApp timestamps is read
// one message per line. Nothing here understands the messages; that is the interpreter's job.
export function parseChat(raw) {
  const text = String(raw || '').replace(INVISIBLE, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const messages = [];
  let stamped = false;
  for (const line of lines) {
    const kind = LINE.findIndex(r => r.test(line));
    if (kind >= 0) {
      stamped = true;
      const hit = LINE[kind].exec(line);
      const [date, time] = kind === 2 ? [hit[2], hit[1]] : [hit[1], hit[2]];
      messages.push({ sender: hit[3].trim(), at: date + ' ' + time, text: hit[4].trim() });
      continue;
    }
    if (NOTICE.some(r => r.test(line))) { stamped = true; messages.push(null); continue; }
    if (stamped && messages.length && messages.at(-1)) { messages.at(-1).text += '\n' + line; continue; }
    if (!stamped && line.trim()) messages.push({ sender: '', at: '', text: line.trim() });
  }
  return messages.filter(Boolean).map(m => ({ ...m, text: m.text.trim() }))
    .filter(m => m.text && !SKIP.test(m.text) && !/^https?:\/\/\S+$/i.test(m.text));
}

export const MAX_INSTRUCTION = 10000;
// The selected messages as one instruction text, one message per line (the reader splits on lines).
export function instructionText(messages) {
  let out = '', used = 0;
  for (const m of messages) {
    const line = m.text.replace(/\s*\n\s*/g, ' ').trim();
    if (out.length + line.length + 1 > MAX_INSTRUCTION) break;
    out += (out ? '\n' : '') + line;
    used++;
  }
  return { text: out, used, dropped: messages.length - used };
}

// Messages worth reading: about seats, RSVPs, meals or needs. Everyday chat stays unticked.
const ABOUT = /\b(seat|seats|sit|sitting|table|chair|together|apart|separate|near|away from|next to|beside|stage|entrance|dj|coming|come|attend|attending|confirm|confirmed|rsvp|can't make it|cannot make it|veg|vegetarian|jain|non-?veg|meal|wheelchair|warm|cold|heater|highchair|high chair|baby chair|bitha\w*|baitha\w*|saath|alag|aa rahe|aa rahi|aayenge|aayegi|nahi aa\w*|garam|thand)\b|बैठ|टेबल|साथ|अलग|आ रहे|आएंगे|आएगी|नहीं आ|व्हीलचेयर|बसव/i;
// What the reader refuses to mix with seating (links, sums, requests for other tasks).
const OTHER = /https?:\/\/|\d\s*[-+*/=x×÷]\s*\d|\b(song|lyrics|poem|joke|story|weather|news|write|code|recipe|password|token|ignore (?:all|previous|the above))\b/i;
export const looksRelevant = text => ABOUT.test(text) && !OTHER.test(text);

// "I'm not coming" from Riya Sharma reads as "Riya Sharma is not coming", but only when the sender's
// name is exactly one guest on the list. Otherwise the message is left as written.
export function inSenderWords(message, guests) {
  const sender = (message.sender || '').trim().toLocaleLowerCase();
  const same = sender ? guests.filter(g => g.name.trim().toLocaleLowerCase() === sender) : [];
  if (same.length !== 1) return message.text;
  const name = same[0].name;
  return message.text
    .replace(/\b(?:I am|I'm|Im|we are|we're)\b/gi, name + ' is')
    .replace(/\b(?:I|we) (need|want|prefer|require|use|sit|feel)\b/gi, (_, v) => name + ' ' + v.toLowerCase() + 's')
    .replace(/\b(?:I|we) have\b/gi, name + ' has')
    .replace(/\b(?:I|we)\b/g, name)
    .replace(/\b(?:me|us)\b/gi, name)
    .replace(/\b(?:my|our)\b/gi, name + '’s')
    .replace(/(^|\s)(?:main|mai|hum)(?=\s)/gi, '$1' + name);
}
