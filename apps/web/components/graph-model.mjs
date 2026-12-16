// Graph indices always refer to the original import, including after filtering.
export function graphIndex(graph) {
  const groups = graph.families.map((family, i) =>
    ({ ...family, kind: 'Family', id: 'family-' + i, relation: 'Belongs to' }));
  const status = Object.entries(graph.rsvp).map(([id, members]) =>
    ({ kind: 'RSVP', id, members, name: id[0].toUpperCase() + id.slice(1), relation: 'RSVP' }));
  const needs = Object.entries(graph.needs).map(([id, members]) => ({
    kind: 'Need', id, members, name: id === 'wheelchair' ? 'Wheelchair' : 'Warmth', relation: 'Needs'
  }));
  const people = graph.guests.map((g, index) => ({
    ...g, index, id: '@' + (index + 1), kind: 'Guest', links: []
  }));
  const nodes = new Map();
  for (const group of [...groups, ...status, ...needs]) {
    if (!group.members.length) continue;
    nodes.set(group.id, group);
    for (const i of group.members) people[i].links.push(group);
  }
  for (const person of people) {
    person.search = [person.name, ...person.links.map(g => g.name)].join(' ').normalize('NFKC').toLowerCase();
    nodes.set(person.id, person);
  }
  return { nodes, people, families: groups.length };
}

export function filterPeople(model, query, filter, matches) {
  const term = query.trim().normalize('NFKC').toLowerCase();
  return model.people.filter(g => {
    if (term.startsWith('@') ? g.id !== term : !g.search.includes(term)) return false;
    if (filter === 'matches') return matches.has(g.index);
    return !filter || g.links.some(group => group.id === filter);
  });
}

export function diagram(people, compact) {
  const width = compact ? 420 : 800;
  const groups = [...new Set(people.flatMap(g => g.links))];
  const families = groups.filter(g => g.kind === 'Family');
  const other = groups.filter(g => g.kind !== 'Family').sort((a,b) => b.kind.localeCompare(a.kind));
  const height = Math.max(compact ? 340 : 450, Math.max(people.length, other.length) * (compact ? 77 : 82));
  const nodes = [], edges = [];
  const column = (list, x) => list.forEach((item, i) => {
    nodes.push({ ...item, x: width * x, y: height * (i + .5) / list.length - 9 });
  });
  column(families, .16);
  column(people, families.length ? .5 : .28);
  column(other, families.length ? .84 : .72);
  for (const guest of people) {
    for (const group of guest.links) {
      edges.push({ guest, group, id: guest.id + '/' + group.id });
    }
  }
  return { nodes, edges, width, height };
}
