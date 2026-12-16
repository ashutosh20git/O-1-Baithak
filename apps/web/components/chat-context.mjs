export function chatRequest(draft, requirements, provider) {
  const { graphKey, guests = [] } = draft.document || {};
  return {
    requirements, interpretationProvider: provider,
    // Only older saved plans need to supply a roster directly.
    ...(graphKey ? { graphKey } : {}),
    guests: graphKey ? [] : guests.map(({ name, family }, i) => ({ id: String(i + 1), name, family })),
    tables: [],
    conversation: {
      state: draft.facts,
      history: draft.turns.filter(t => !t.local).slice(-12).map(({ role, text }) => ({ role, text }))
    }
  };
}

export function attachList(draft, document) {
  const facts = { ...draft.facts };
  // A new roster invalidates references and questions about the previous file.
  if (draft.document) {
    delete facts.rules;
    delete facts.needs;
    delete facts.names;
  }
  delete facts.includePending;
  const turns = draft.document ? [] : [...draft.turns];
  const count = document?.guests.length;
  turns.push({ role: 'assistant', local: true, text: document
    ? `I found ${count} ${count === 1 ? 'guest' : 'guests'} in ${document.fileName}. Ask about the list or start arranging seats.`
    : 'I’ve removed the list, its chat and guest rules from this draft. Your table settings are unchanged.' });
  return { ...draft, document, facts, turns, scene: null, listSent: false };
}

// Information requests leave both the solved map and the pending question intact.
export function addAnswer(draft, text, { status, message, sources, graphMatches }) {
  const local = status !== 'answer';
  return { ...draft, turns: [...draft.turns,
    { role: 'user', text, local },
    { role: 'assistant', text: message, sources, graphMatches, local: true, choices: draft.turns.at(-1)?.choices }
  ] };
}

// The solved assignments live in this tab. Guest-list data cannot tell us where someone sits.
export function askMap(scene, message) {
  if (!scene) return null;
  const question = message.trim().replace(/[?.!]+$/, '').trim();
  const at = question.match(/^who(?:'s|’s| is| sits| will sit)(?: seated| sitting)? at table\s*#?(\d+)$/i);
  if (at) {
    const table = scene.tables[Number(at[1]) - 1];
    if (!table) return { status: 'map', message: `This map has tables 1 to ${scene.tables.length}.` };
    const names = table.chairs.flatMap(c => c.name ? [c.name] : []);
    const unnamed = table.chairs.filter(c => c.unnamed).length;
    if (unnamed) names.push(`${unnamed} unnamed ${unnamed === 1 ? 'guest' : 'guests'}`);
    return { status: 'map', message: names.length ? `${table.name} seats ${names.join(', ')}.` : `${table.name} is empty.` };
  }
  const where = question.match(/^(?:where (?:is|will)|which table is) (.+?) (?:seated|sitting|sit)(?: at)?$/i);
  if (!where) return null;
  const name = where[1].trim().toLowerCase();
  const seats = scene.tables.flatMap(table => table.chairs.flatMap((chair, i) =>
    chair.name?.toLowerCase() === name ? [`${table.name}, chair ${i + 1}`] : []));
  if (!seats.length) return { status: 'map', message: 'I couldn’t match that full name on the current map. Try a full name or search in the map.' };
  return { status: 'map', message: seats.length === 1
    ? `${where[1]} is at ${seats[0]}.`
    : `Several guests share that name. They’re at ${seats.join(' and ')}.` };
}
