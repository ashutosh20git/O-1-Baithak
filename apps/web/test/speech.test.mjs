import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectSpeech, joinSpeech } from '../components/speech.mjs';

test('recognition appends finalized phrases once and keeps interim speech separate', () => {
  const seen = new Set();
  const final = Object.assign([{ transcript: ' keep grandparents warm ' }], { isFinal: true });
  const interim = Object.assign([{ transcript: 'and wheelchair' }], { isFinal: false });
  const first = collectSpeech([final, interim], 0, seen);
  assert.deepEqual(first, { final: 'keep grandparents warm', interim: 'and wheelchair' });
  assert.equal(joinSpeech('Seat family together.', first.final), 'Seat family together. keep grandparents warm');
  const next = collectSpeech([final, Object.assign([{ transcript: 'and wheelchair access' }], { isFinal: true })], 0, seen);
  assert.deepEqual(next, { final: 'and wheelchair access', interim: '' });
});
