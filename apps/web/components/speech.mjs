export function joinSpeech(existing, addition) {
  const text = addition.trim();
  if (!text) return existing;
  return existing + (existing && !/\s$/.test(existing) ? ' ' : '') + text;
}

export function collectSpeech(results, startIndex, finalIndexes) {
  let interim = '';
  let final = '';
  for (let index = 0; index < results.length; index++) {
    const result = results[index];
    if (result.isFinal && index >= (startIndex ?? 0) && !finalIndexes.has(index)) {
      finalIndexes.add(index);
      final = joinSpeech(final, result[0].transcript);
    } else if (!result.isFinal) interim = joinSpeech(interim, result[0].transcript);
  }
  return { final, interim };
}

export async function localAvailability(Recognition, language) {
  if (!Recognition?.available || !Recognition.prototype || !('processLocally' in Recognition.prototype)) return 'unavailable';
  let timer;
  try {
    const result = await Promise.race([
      Recognition.available({ langs: [language], processLocally: true }),
      new Promise(resolve => { timer = setTimeout(() => resolve('unavailable'), 3500); })
    ]);
    return result === 'available' ? 'available' : 'unavailable';
  } catch { return 'unavailable'; }
  finally { clearTimeout(timer); }
}

const errors = {
  'not-allowed': 'Allow microphone access in site settings and your device’s privacy settings, then try again.',
  'service-not-allowed': 'This browser has disabled speech recognition. Check your browser settings.',
  'audio-capture': 'Check that the selected microphone is connected and available.',
  'language-not-supported': 'Choose another speech language supported by your browser.',
  'no-speech': 'No speech detected. Check the microphone and try again.',
  'network': 'The browser speech service is unreachable. Check your connection and try again, or use keyboard dictation.'
};

export function browserDictation(Recognition, language, append, status, done, local = false) {
  let engine, timer, pending = '', finished = false, stopping = false, received = false;
  function detach(cancel) {
    clearTimeout(timer);
    const previous = engine;
    engine = null;
    if (!previous) return;
    previous.onstart = previous.onerror = previous.onend = previous.onresult = null;
    if (cancel) { try { previous.abort(); } catch { /* already closed */ } }
  }
  function finish(message, code) {
    if (finished) return;
    finished = true;
    detach(true);
    if (pending) append(pending);
    done(message || (pending ? 'Check the last phrase before sending.' :
      received ? 'Dictation added. Review the text before sending.' : errors['no-speech']), code);
  }
  function connect(retry) {
    const active = engine = new Recognition();
    const seen = new Set();
    active.lang = language;
    active.continuous = !retry;
    active.interimResults = !retry;
    if (local) active.processLocally = true;
    active.onstart = () => {
      if (stopping) return;
      clearTimeout(timer);
      status(local ? 'Listening on this device…' : retry ? 'Reconnected. Listening...' : 'Listening…');
    };
    active.onresult = event => {
      const { final, interim } = collectSpeech(event.results, event.resultIndex, seen);
      pending = interim;
      if (final) { received = true; append(final); }
      status(interim ? 'Listening… ' + interim : 'Listening…');
    };
    function resume() {
      if (stopping) return finish();
      detach(false);
      if (pending) { append(pending); pending = ''; received = true; }
      status('Resuming dictation...');
      timer = setTimeout(() => {
        try { connect(false); } catch { finish('Could not resume dictation. Try again.'); }
      }, 180);
    }
    active.onerror = ({ error }) => {
      if (error === 'no-speech') return resume();
      if (error === 'network' && !local && !retry && !stopping && !received && !pending) {
        detach(true);
        status('Reconnecting to browser speech…');
        timer = setTimeout(() => {
          try { connect(true); } catch { finish(errors.network, 'network'); }
        }, 900);
        return;
      }
      finish(errors[error] || 'Dictation stopped. Try again.', error);
    };
    active.onend = resume;
    timer = setTimeout(() => finish('Microphone did not start. Check site permissions.'), 20000);
    try { active.start(); } catch (error) { detach(true); throw error; }
  }
  connect(false);
  return {
    stop() {
      stopping = true;
      clearTimeout(timer);
      if (!engine) return finish('Dictation stopped.');
      timer = setTimeout(() => finish(), 3000);
      try { engine.stop(); } catch { finish(); }
    },
    abort() { finished = true; detach(true); }
  };
}

