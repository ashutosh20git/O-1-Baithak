import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectSpeech, joinSpeech, browserDictation, localAvailability } from '../components/speech.mjs';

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

test('stop retains an unfinished phrase and avoids repeating a late final', () => {
  for (const final of [false, true]) {
    let engine;
    class Recognition {
      start() { engine = this; this.onstart(); }
      stop() {
        if (final) this.onresult({ results: [Object.assign([{ transcript: 'Final words' }], { isFinal: true })] });
        this.onend();
      }
    }
    const words = [];
    const session = browserDictation(Recognition, 'hi-IN', text => words.push(text), () => {}, () => {});
    assert.equal(engine.lang, 'hi-IN');
    engine.onresult({ results: [[{ transcript: 'Last words' }]] });
    session.stop();
    assert.deepEqual(words, [final ? 'Final words' : 'Last words']);
  }
});

test('a recognition error releases the UI without waiting for an end event', () => {
  let engine, message;
  class Recognition { start() { engine = this; } }
  browserDictation(Recognition, 'en-IN', () => {}, () => {}, text => { message = text; });
  engine.onerror({error: 'not-allowed'});
  assert.match(message, /microphone access/i);
  assert.equal(engine.onresult, null);
});

test('a dropped speech connection retries once with a fresh single-phrase recognizer', async () => {
  const engines = [];
  let error;
  class Recognition {
    start() { engines.push(this); this.onstart(); }
    abort() {}
  }
  browserDictation(Recognition, 'en-IN', () => {}, () => {}, (_, code) => { error = code; });
  engines[0].onerror({error:'network'});
  assert.equal(engines[0].onend, null);
  await new Promise(resolve => setTimeout(resolve, 1000));
  assert.equal(engines.length, 2);
  assert.equal(engines[1].continuous, false);
  assert.equal(engines[1].lang, 'en-IN');
  engines[1].onerror({error:'network'});
  assert.equal(error, 'network');
});

test('installed languages use native local processing without an online retry', async () => {
  let engine;
  class Recognition {
    get processLocally() { return this.local; }
    set processLocally(value) { this.local = value; }
    static async available(options) {
      assert.deepEqual(options, {langs:['hi-IN'], processLocally:true});
      return 'available';
    }
    start() { engine = this; }
  }
  assert.equal(await localAvailability(Recognition,'hi-IN'), 'available');
  assert.equal(await localAvailability(undefined,'hi-IN'), 'unavailable');
  const session = browserDictation(Recognition,'hi-IN',()=>{},()=>{},()=>{},true);
  assert.equal(engine.local,true);
  session.abort();
  assert.equal(engine.onresult,null);
});

test('a downloadable language uses online speech without installing anything', async () => {
  let installs = 0;
  class Recognition {
    get processLocally() { return false; }
    static async available() { return 'downloadable'; }
    static async install() { installs++; }
  }
  assert.equal(await localAvailability(Recognition, 'en-IN'), 'unavailable');
  assert.equal(installs, 0);
});

test('stop during a connection retry cancels the pending restart', async () => {
  let engine, starts = 0;
  class Recognition {
    start() { starts++; engine = this; }
  }
  const session = browserDictation(Recognition,'en-IN',()=>{},()=>{},()=>{});
  engine.onerror({error:'network'});
  session.stop();
  await new Promise(resolve => setTimeout(resolve, 1000));
  assert.equal(starts, 1);
});


test('dictation survives pauses and browser session boundaries until stopped', async () => {
  const engines = [], words = [];
  class Recognition {
    start() { engines.push(this); this.onstart(); }
    stop() { this.onend(); }
  }
  const session = browserDictation(Recognition, 'hi-IN', text => words.push(text), () => {}, () => {});
  engines[0].onresult({ results: [[{ transcript: 'First phrase' }]] });
  engines[0].onend();
  await new Promise(resolve => setTimeout(resolve, 240));
  engines[1].onerror({ error: 'no-speech' });
  await new Promise(resolve => setTimeout(resolve, 240));
  engines[2].onresult({ results: [[{ transcript: 'Second phrase' }]] });
  session.stop();
  assert.deepEqual(words, ['First phrase', 'Second phrase']);
  assert.equal(engines[2].onend, null);
});
