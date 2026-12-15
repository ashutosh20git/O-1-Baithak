import { MAX_GUESTS, MAX_TABLES, MAX_CHAIRS } from '@baithak/config/limits';

// Only facts from the conversation persist. Recompute derived numbers on every edit.
const key = value => String(value).trim().toLowerCase();
const ask = (question, choices = []) => ({ question, choices });
const choice = (label, patch) => ({ label, patch });

export function mergeFacts(previous, changes) {
  const next = { ...previous };
  for (const [field, value] of Object.entries(changes)) {
    if (field === 'question') continue;
    if (value == null) delete next[field];
    else next[field] = value;
  }
  return next;
}

function locations(values, total, columns) {
  const numbers = new Set();
  for (const value of values) {
    if (Number.isInteger(value) && value >= 1 && value <= total) {
      numbers.add(value);
      continue;
    }
    if (!['front','back','left','right','all','center'].includes(value)) return null;
    const rows = Math.ceil(total / columns);
    for (let i = 0; i < total; i++) {
      const x = i % columns, y = Math.floor(i / columns);
      if (value === 'all' || (value === 'front' && !y) || (value === 'back' && y === rows - 1)
        || (value === 'left' && !x) || (value === 'right' && (x === columns - 1 || i === total - 1))
        || (value === 'center' && Math.abs(x - (columns - 1) / 2) <= .5 && Math.abs(y - (rows - 1) / 2) <= .5)) numbers.add(i + 1);
    }
  }
  return numbers;
}

export function buildSeating(facts, roster = [], instructions = '') {
  const { names = [], rules = [], needs = [], includePending } = facts;
  const pending = roster.filter(g => g.rsvp === 'pending').length;
  if (pending && includePending == null) return ask(
    `The list has ${pending} pending RSVPs. Should I include them in this preview?`,
    [choice('Include pending', { includePending: true }), choice('Confirmed only', { includePending: false })]);

  const people = roster.map((g,i) => ({ ...g, ref: '@' + (i+1) }))
    .filter(g => g.rsvp === 'confirmed' || (g.rsvp === 'pending' && includePending));
  if (!roster.length) {
    const mentioned = [...names, ...rules.flatMap(r => r.guests || []), ...needs.map(n => n.name)];
    for (const name of mentioned) {
      if (typeof name !== 'string' || !name.trim() || !key(instructions).includes(key(name)))
        return ask(`Which guest did you mean by “${name}”? Please give their name as it should appear.`);
      if (!people.some(g => key(g.name) === key(name))) people.push({ name: name.trim() });
    }
  }
  if (roster.length && !people.length) return ask('There are no attending guests in this selection. Include pending guests or change the list?');
  let { count, size, tableCount } = facts;
  for (const [value, label, max] of [[count,'seats',MAX_GUESTS], [size,'chairs per table',30], [tableCount,'tables',MAX_TABLES]]) {
    if (value != null && (!Number.isInteger(value) || value < 1 || value > max))
      return ask(`How many ${label} should I use? I can plan for 1 to ${max}.`);
  }
  count ??= roster.length ? people.length : (size && tableCount ? size * tableCount : null);
  if (!count) return ask('How many people should I make room for, including anyone whose name you haven’t given yet?',
    people.length ? [choice(`Just these ${people.length}`, { count: people.length })] : []);
  if (count < people.length) return ask(`I have ${people.length} people for ${count} places. Should I expand the plan?`,
    [choice(`Seat all ${people.length}`, { count: people.length })]);
  if (count > MAX_GUESTS) return ask('This exceeds the limit of 5,000 people. How many should I seat in this plan?');
  if (!size && !tableCount) return ask(`How many people should sit at each table for ${count} guests?`,
    [...new Set([6,8,10,12].map(n => Math.min(n,count)))].filter(n => Math.ceil(count/n)<=MAX_TABLES)
      .map(size => choice(`${size} per table`, { size })));
  size ??= Math.ceil(count / tableCount);
  tableCount ??= Math.ceil(count / size);
  if (size > 30 || tableCount > MAX_TABLES || size * tableCount > MAX_CHAIRS)
    return ask('Could you adjust the layout to fit up to 1,000 tables, 30 chairs per table and 6,000 chairs overall?');
  if (size * tableCount < count) {
    const required = Math.ceil(count / size);
    return ask(`Those tables fit ${size * tableCount} people, leaving ${count - size * tableCount} without a seat. Can I add tables?`,
      required <= MAX_TABLES ? [choice(`Use ${required} tables`, { tableCount: required })] : []);
  }
  const columns = facts.columns ?? Math.min(tableCount, Math.ceil(Math.sqrt(tableCount * 1.35)));
  if (!Number.isInteger(columns) || columns < 1 || columns > tableCount)
    return ask(`How many tables across should I arrange? There are ${tableCount} tables.`);
  const missing = ['heaters','fans'].filter(k => !facts[k]);
  if (missing.length) {
    const device = missing.join(' and ');
    return ask(`Where are the ${device}? You can give table numbers, a side of the room, or say none. Table 1 starts at the front left.`,
      [choice('None', Object.fromEntries(missing.map(k => [k, []]))),
        ...(missing.length === 1 ? ['front','back','left','right'].map(side => choice(side, { [device]: [side] })) : [])]);
  }
  const warm = locations(facts.heaters, tableCount, columns);
  const fans = locations(facts.fans, tableCount, columns);
  if (!warm || !fans) return ask(`Which tables have ${!warm ? 'heaters' : 'fans'}? The table numbers run from 1 to ${tableCount}.`);

  const guests = people.map((g,i) => ({
    id: 'g' + (i+1), name: g.name, rsvp: 'confirmed',
    warmRequired: !!g.warmRequired, wheelchair: !!g.wheelchair
  }));
  function resolve(name) {
    const matches = people.map((g,i) => ({g,i})).filter(({g}) => g.ref === name || key(g.name) === key(name));
    if (matches.length !== 1) {
      const options = matches.map(({g}) => g.ref + (g.family ? ' ' + g.family : '')).join(', ');
      throw new Error(options ? `Which ${name} did you mean? Reply with the row reference. ${options}` :
        `I can’t match “${name}” with an attending guest. Which name on the list should I use?`);
    }
    return guests[matches[0].i];
  }
  const applied = [], summary = [];
  try {
    for (const need of needs) {
      const g = resolve(need.name);
      if (need.warmRequired === true) g.warmRequired = true;
      if (need.wheelchair === true) g.wheelchair = true;
    }
    for (const rule of rules) {
      const members = Array.isArray(rule.guests) ? rule.guests.map(resolve) : [];
      const ids = members.map(g => g.id);
      if (!members.length || new Set(ids).size !== ids.length ||
          !['together','apart','fixed_table'].includes(rule.type) ||
          (rule.type === 'apart' && ids.length !== 2) || (rule.type === 'together' && ids.length < 2))
        return ask('Which guests should sit together or apart? Please use their full names.');
      const fixed = rule.type === 'fixed_table';
      if (fixed && (!Number.isInteger(rule.table) || rule.table < 1 || rule.table > tableCount))
        return ask(`Which table between 1 and ${tableCount} should I use for ${rule.guests.join(', ')}?`);
      applied.push({ type: rule.type, guests: ids, ...(fixed ? { tableId: 't' + rule.table } : {}) });
      summary.push(members.map(g => g.name).join(', ') + (fixed ? ' at table ' + rule.table : ' ' + rule.type));
    }
  } catch (error) { return ask(error.message); }

  const access = facts.accessible || [];
  if (access.some(n => !Number.isInteger(n) || n < 1 || n > tableCount))
    return ask(`Which tables from 1 to ${tableCount} have wheelchair spaces?`);
  if (access.some(n => access.filter(x => x === n).length > size))
    return ask('One table has more wheelchair spaces than chairs. Which tables should have those spaces?');
  const needed = guests.filter(g => g.wheelchair).length;
  if (needed > access.length) return ask(`Which tables have room for ${needed} wheelchair users? Repeat a table number for each space there.`);
  if (!warm.size && guests.some(g => g.warmRequired))
    return ask('Some guests need warmth. Which tables can you confirm will be heated?');
  const tables = Array.from({ length: tableCount }, (_,i) => {
    const n = i + 1, id = 't' + n, accessible = access.filter(x => x === n).length;
    return { id, name: 'Table ' + n, fan: fans.has(n), heater: warm.has(n),
      chairs: Array.from({ length: size }, (_,j) => ({
        id: id + '-' + (j+1), warm: warm.has(n), wheelchair: j < accessible
      })) };
  });
  for (const g of guests) {
    if (g.warmRequired) summary.push(g.name + ' near a heater');
    if (g.wheelchair) summary.push(g.name + ' in a wheelchair space');
  }
  // Anonymous places carry no personal constraints. Fill free chairs after solving for named guests.
  return { plan: { guests, tables, rules: applied }, count, columns, summary };
}

export function assignPlaces(layout, assignments) {
  const { plan, count } = layout;
  const byChair = new Map();
  const chairs = new Set(plan.tables.flatMap(t => t.chairs.map(c => c.id)));
  for (const g of plan.guests) {
    const seat = assignments[g.id];
    if (!chairs.has(seat) || byChair.has(seat)) throw new Error('Incomplete seating returned. Please retry.');
    byChair.set(seat, g.name);
  }
  let remaining = count - plan.guests.length;
  const tables = plan.tables.map(t => ({ ...t, chairs: t.chairs.map(c => {
    const name = byChair.get(c.id);
    const unnamed = !name && remaining > 0;
    if (unnamed) remaining--;
    return { ...c, name, unnamed };
  }) }));
  return { tables, count, columns: layout.columns, summary: layout.summary };
}
