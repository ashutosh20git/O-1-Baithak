import test from 'node:test';
import assert from 'node:assert/strict';
import { addAnswer, askMap, attachList, chatRequest } from '../components/chat-context.mjs';

const file = {
  fileName: 'guests.pdf', graphKey: 'documents/example.pdf',
  guests: [{ name: 'Uma Rao', family: 'Rao' }, { name: 'Dev Rao', family: 'Rao' }]
};
const scene = { tables: [
  { name: 'Table 1', chairs: [{}, { name: 'Uma Rao' }, { unnamed: true }] },
  { name: 'Table 2', chairs: [{ name: 'Uma Rao' }, { name: 'Dev Rao' }] }
] };

test('a saved graph replaces the roster in interpretation requests', () => {
  const draft = attachList({ facts: {}, turns: [] }, file);
  const request = chatRequest(draft, 'Who is pending?', 'gemini');
  assert.equal(request.graphKey, file.graphKey);
  assert.deepEqual(request.guests, []);
  assert.doesNotMatch(JSON.stringify(request), /guests\.pdf|Uma Rao/);
  const older = { ...draft, document: { guests: file.guests } };
  assert.deepEqual(chatRequest(older, 'Seat Uma Rao', 'gemini').guests[0], { id: '1', ...file.guests[0] });
});

test('answers preserve choices and map, only the graph question enters follow-up context', () => {
  const choices = [{ label: '8 per table', patch: { size: 8 } }];
  const question = { role: 'assistant', text: 'How many people at each table?' };
  const draft = { document: file, facts: { count: 2 }, turns: [{ ...question, choices }], scene };
  const sources = [{ ref: '@1', page: 1, row: 2 }];
  const asked = addAnswer(draft, 'Which family is Uma in?', { status: 'answer', message: 'Rao', sources });
  assert.deepEqual(asked.turns.at(-1).sources, sources);
  const rejected = addAnswer(asked, '2+2?', { status: 'out_of_scope', message: 'Ask about seating.' });
  const result = addAnswer(rejected, 'Who is at table 2?', askMap(scene, 'Who is at table 2?'));
  assert.equal(result.scene, scene);
  assert.equal(result.facts, draft.facts);
  assert.deepEqual(result.turns.at(-1).choices, choices);
  assert.deepEqual(chatRequest(result, 'Seat them together', 'gemini').conversation.history, [
    question, { role: 'user', text: 'Which family is Uma in?' }
  ]);
});

test('removing a list clears its history, rules, map and references while keeping the layout', () => {
  const draft = {
    document: file, turns: [{ role: 'user', text: 'Seat Uma Rao' }], scene, listSent: true,
    facts: { size: 6, includePending: true, names: ['Dev Rao'], needs: [{ name: '@2' }], rules: [{ guests: ['@1'] }] }
  };
  const detached = attachList(draft, null);
  assert.deepEqual(detached.facts, { size: 6 });
  assert.equal(detached.scene, null);
  assert.doesNotMatch(JSON.stringify(detached), /Rao|example.pdf|@1|@2/);
  assert.equal(detached.listSent, false);
});

test('map questions use actual assignments, identify duplicate names and never swallow edits', () => {
  assert.equal(askMap(null, 'Who is at table 1?'), null);
  assert.match(askMap(scene, 'Who is at table 1?').message, /Uma Rao, 1 unnamed guest/);
  assert.match(askMap(scene, 'Who’s sitting at table 3?').message, /1 to 2/);
  assert.match(askMap(scene, 'Where is Dev Rao seated?').message, /Table 2, chair 2/);
  assert.match(askMap(scene, 'Where is Uma Rao sitting?').message, /Table 1, chair 2 and Table 2, chair 1/);
  assert.equal(askMap(scene, 'Move Dev Rao to table 1'), null);
  assert.equal(askMap(scene, 'Who is at table 1? Move them to table 2'), null);
});
