import test from 'node:test';
import assert from 'node:assert/strict';
import { parseChat, instructionText, looksRelevant, inSenderWords, seatText, familyText, familyContact, MAX_INSTRUCTION } from '../components/whatsapp.mjs';
import { applyInbox, needsChange, whatsapp } from '../components/portal.mjs';
import { missingKeys } from '../components/i18n-ui.mjs';

test('reads Android, iPhone and copied WhatsApp messages, dropping media, notices and bare links', () => {
  const android = '20/12/26, 7:15 pm - Riya Sharma: I need a warm seat\n20/12/26, 7:16 pm - Nitin: Mama ji is coming\nwith 2 kids\n' +
    '20/12/26, 7:17 pm - Nitin: <Media omitted>\n20/12/26, 7:18 pm - Pooja added Rahul\n20/12/26, 7:19 pm - Rahul: https://maps.example/x\n' +
    '20/12/26, 7:20 pm - Rahul: This message was deleted';
  assert.deepEqual(parseChat(android).map(m => [m.sender, m.text]), [['Riya Sharma', 'I need a warm seat'], ['Nitin', 'Mama ji is coming\nwith 2 kids']]);
  const ios = '‎[20/12/26, 7:15:03 PM] Riya Sharma: I am not coming\n[20/12/26, 7:16:00 PM] Nitin: ‎image omitted';
  assert.deepEqual(parseChat(ios).map(m => m.text), ['I am not coming']);
  const copied = '[7:15 pm, 20/12/2026] Riya Sharma: Seat me near the entrance';
  assert.deepEqual(parseChat(copied), [{ sender: 'Riya Sharma', at: '20/12/2026 7:15 pm', text: 'Seat me near the entrance' }]);
  assert.deepEqual(parseChat('Keep Raj apart from Amit\n\nRiya needs a wheelchair').map(m => m.text), ['Keep Raj apart from Amit', 'Riya needs a wheelchair']);
});

test('first person becomes the sender only when the sender is exactly one guest', () => {
  const guests = [{ name: 'Riya Sharma' }, { name: 'Raj Deshpande' }, { name: 'Raj Deshpande' }];
  assert.equal(inSenderWords({ sender: 'Riya Sharma', text: 'I am not coming' }, guests), 'Riya Sharma is not coming');
  assert.equal(inSenderWords({ sender: 'Riya Sharma', text: 'I need a warm seat and I have a baby' }, guests), 'Riya Sharma needs a warm seat and Riya Sharma has a baby');
  assert.equal(inSenderWords({ sender: 'Riya', text: 'I am not coming' }, guests), 'I am not coming');
  assert.equal(inSenderWords({ sender: 'Raj Deshpande', text: 'I need a warm seat' }, guests), 'I need a warm seat');
});

test('only seating, RSVP and needs messages are chosen by default; the reader never gets links or sums', () => {
  assert.equal(looksRelevant('Happy birthday Dadi!'), false);
  assert.equal(looksRelevant('Mama ji is coming with 2 kids'), true);
  assert.equal(looksRelevant('Riya ko garam jagah chahiye'), true);
  assert.equal(looksRelevant('Seat list here https://x.example'), false);
  const many = Array.from({ length: 400 }, (_, i) => ({ text: 'Keep guest number ' + i + ' near the stage please' }));
  const { text, used, dropped } = instructionText(many);
  assert.ok(text.length <= MAX_INSTRUCTION && used + dropped === 400 && dropped > 0);
});

test('seat and family messages carry each person’s own link and approved seat', () => {
  const seat = seatText('en', { name: 'Riya Sharma' }, 'Anvi & Sahaj', { table: 'Table 8', chair: '9' }, 'https://x/guest?t=abc');
  assert.match(seat, /Riya.*Table 8, chair 9.*https:\/\/x\/guest\?t=abc/);
  const members = [{ name: 'Riya Sharma', link: 'L1', table: 'Table 8', chair: '9' }, { name: 'Pari Sharma', link: 'L2', table: 'Table 8', chair: '10' }];
  const family = familyText('hi', 'Sharma', 'Anvi & Sahaj', members, 'seat');
  assert.match(family, /Sharma परिवार/);
  assert.match(family, /Riya Sharma – Table 8, कुर्सी 9: L1/);
  assert.equal(familyContact([{ name: 'A' }, { name: 'B', phone: '98200 12345' }]).name, 'B');
  assert.equal(whatsapp('98200 12345', 'hi'), 'https://wa.me/919820012345?text=hi');
  assert.deepEqual(missingKeys(), { hi: [], gu: [] });
});

test('needs from a guest link become a request to approve, never a silent change', () => {
  const p = { id: 'f1', guests: [{ id: 'g1', name: 'Riya', portalToken: 'tok', wheelchair: true, rsvp: 'pending' }], assignments: {} };
  const events = [{ id: 'e1', type: 'rsvp', token: 'tok', functions: { f1: 'confirmed' }, needs: { wheelchair: true, warm: true }, needsNote: 'Near the door please', at: '2026-12-20T10:00:00Z' }];
  const sum = applyInbox(p, events, true);
  assert.equal(sum.needs, 1);
  assert.equal(p.guests[0].warmRequired, undefined);  // not applied
  assert.deepEqual(p.requests.map(r => [r.kind, r.needs, r.text, r.status]), [['needs', { warmRequired: true }, 'Near the door please', 'open']]);
  applyInbox(p, events, true);  // a replayed reply adds nothing
  assert.equal(p.requests.length, 1);
  assert.deepEqual(needsChange({ wheelchair: true }, { wheelchair: true }), {});
});
