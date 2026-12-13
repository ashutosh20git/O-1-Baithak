export function joinSpeech(existing, addition) {
  const text = addition.trim();
  if (!text) return existing;
  return existing + (existing && !/\s$/.test(existing) ? ' ' : '') + text;
}

export function collectSpeech(results, startIndex, finalIndexes) {
  let interim = '';
  let final = '';
  for (let index = startIndex; index < results.length; index++) {
    const result = results[index];
    if (result.isFinal && !finalIndexes.has(index)) {
      finalIndexes.add(index);
      final = joinSpeech(final, result[0].transcript);
    } else if (!result.isFinal) interim = joinSpeech(interim, result[0].transcript);
  }
  return { final, interim };
}
