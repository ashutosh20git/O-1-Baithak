// "1 issue", "3 issues": pluralise a counted noun for display.
export const count = (n, word, plural = word + 's') => `${n} ${n === 1 ? word : plural}`;

// Short guest reference, shown only when another guest shares the same name.
const seen = new WeakMap();
export function guestTag(guests, guest) {
  let dupes = seen.get(guests);
  if (!dupes) {
    const counts = new Map();
    for (const g of guests) counts.set(g.name, (counts.get(g.name) || 0) + 1);
    dupes = new Set([...counts].filter(([, n]) => n > 1).map(([name]) => name));
    seen.set(guests, dupes);
  }
  return dupes.has(guest.name) ? '#' + guest.id.slice(0, 4) : '';
}
