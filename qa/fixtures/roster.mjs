// SYNTHETIC test roster for the QA harness only. Never imported by product code or sent to a model.
// Reconstructed from the counts in the verification brief because the original guest-list PDFs
// were not available: 400 guests, 112 families, 200 per side, 397 confirmed and 3 pending.

// Small seeded generator, so every run builds the same roster.
export function random(seed = 20261220) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const shuffle = (list, rnd) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
};

export const COLUMNS = ['Guest ID', 'Guest Name', 'Family ID', 'Side', 'Relationship', 'Age Group', 'RSVP', 'Meal', 'Needs', 'Notes'];

const SURNAMES = ['Deshpande', 'Kulkarni', 'Joshi', 'Patil', 'Iyer', 'Nair', 'Menon', 'Reddy', 'Rao', 'Gupta', 'Agarwal', 'Mehta',
  'Shah', 'Desai', 'Parikh', 'Kapoor', 'Malhotra', 'Khanna', 'Chopra', 'Bose', 'Ghosh', 'Banerjee', 'Mukherjee', 'Chatterjee',
  'Pillai', 'Varma', 'Bhatt', 'Trivedi', 'Pandey', 'Mishra', 'Tiwari', 'Saxena', 'Srivastava', 'Chauhan', 'Rathore', 'Sethi',
  'Gill', 'Sandhu', 'Dhillon', 'Bajwa', 'Fernandes', "D'Souza", 'Pereira', 'Naidu', 'Hegde', 'Shetty', 'Kamath', 'Bhat',
  'Jain', 'Oswal', 'Kothari', 'Sinha', 'Thakur', 'Yadav', 'Dutta', 'Sen', 'Mathur', 'Bhardwaj', 'Ahuja', 'Bedi'];
const MEN = ['Raj', 'Amit', 'Rohan', 'Vikram', 'Arjun', 'Karan', 'Siddharth', 'Rahul', 'Aditya', 'Nikhil', 'Varun', 'Anil', 'Sunil',
  'Prakash', 'Mahesh', 'Suresh', 'Ramesh', 'Ganesh', 'Kiran', 'Manoj', 'Sanjay', 'Vivek', 'Ashok', 'Deepak', 'Harish', 'Yash',
  'Kabir', 'Ishaan', 'Dev', 'Om', 'Tarun', 'Gaurav', 'Pranav', 'Mohit', 'Sameer', 'Akash', 'Vijay', 'Ajay', 'Naveen', 'Hemant'];
const WOMEN = ['Neha', 'Priya', 'Anjali', 'Kavya', 'Meera', 'Pooja', 'Sneha', 'Divya', 'Shreya', 'Asha', 'Sunita', 'Rekha',
  'Lata', 'Usha', 'Geeta', 'Radha', 'Sita', 'Nisha', 'Ritu', 'Swati', 'Aarti', 'Komal', 'Isha', 'Tara', 'Zoya', 'Ananya',
  'Diya', 'Riya', 'Aditi', 'Ira', 'Mira', 'Leela', 'Kamala', 'Shalini', 'Smita', 'Varsha', 'Madhu', 'Jaya', 'Bhavna', 'Pallavi'];
const KIDS = ['Aarav', 'Vihaan', 'Reyansh', 'Ayaan', 'Advik', 'Saanvi', 'Anika', 'Myra', 'Kiara', 'Avni', 'Pari', 'Navya'];

export function buildRoster() {
  const rnd = random();
  // 111 families for the 397 confirmed guests, then F112, the Sharmas, still pending.
  const sizes = shuffle([...Array(25).fill(2), ...Array(32).fill(3), ...Array(24).fill(4), ...Array(25).fill(5), ...Array(5).fill(6)], rnd);
  // Assign sides so each holds exactly 200: the groom side already has the 3 Sharmas.
  // Subset sum over a seeded order: which families make up the other 197 groom-side guests.
  const order = shuffle([...sizes.keys()], rnd);
  const reach = new Map([[0, []]]);
  for (const i of order) for (const [total, picked] of [...reach]) {
    const next = total + sizes[i];
    if (next <= 197 && !reach.has(next)) reach.set(next, [...picked, i]);
  }
  if (!reach.has(197)) throw new Error('Could not split the sides evenly.');
  const sides = new Array(111).fill('Bride');
  for (const i of reach.get(197)) sides[i] = 'Groom';

  const guests = [], families = [];
  let n = 0;
  const surnames = shuffle(SURNAMES, rnd);
  sizes.forEach((size, f) => {
    const familyId = 'F' + String(f + 1).padStart(3, '0');
    const surname = surnames[f % surnames.length];
    const side = sides[f];
    const couple = side === 'Bride' ? "Bride's" : "Groom's";
    const kin = ['uncle', 'aunt', 'cousin', 'family friend', 'colleague', 'neighbour', 'grandparent', 'classmate'][Math.floor(rnd() * 8)];
    families.push({ id: familyId, name: surname, side });
    for (let k = 0; k < size; k++) {
      n++;
      const child = k >= 2 && rnd() < 0.45;
      const woman = k === 1 || (!child && rnd() < 0.5);
      const first = child ? KIDS[Math.floor(rnd() * KIDS.length)] : (woman ? WOMEN : MEN)[Math.floor(rnd() * 40)];
      guests.push({ id: 'G' + String(n).padStart(3, '0'), name: first + ' ' + surname, familyId, side,
        relation: `${couple} ${kin}`, age: child ? 'Child' : 'Adult', rsvp: 'Confirmed', meal: '', needs: [], notes: '' });
    }
  });

  // Named guests from the brief.
  const set = (id, patch) => Object.assign(guests.find(g => g.id === id), patch);
  set('G005', { name: 'Neha Kulkarni', age: 'Adult' });
  set('G006', { name: 'Raj Deshpande', age: 'Adult' });
  set('G341', { name: 'Raj Ghosh', age: 'Adult' });
  // Two real people with one name, in different families, for duplicate review.
  set('G120', { name: 'Amit Shah', age: 'Adult' });
  set('G287', { name: 'Amit Shah', age: 'Adult' });

  // Four infants, each needing a highchair; five seniors using wheelchairs; elders needing warmth.
  const pool = guests.filter(g => g.age === 'Child' && !['G005', 'G006', 'G341'].includes(g.id));
  for (const g of shuffle(pool, rnd).slice(0, 4)) Object.assign(g, { age: 'Infant', needs: ['Highchair'] });
  const elders = shuffle(guests.filter(g => g.age === 'Adult' && !['G005', 'G006', 'G341', 'G120', 'G287'].includes(g.id)), rnd);
  for (const g of elders.slice(0, 5)) Object.assign(g, { age: 'Senior', needs: ['Wheelchair'] });
  for (const g of elders.slice(5, 8)) Object.assign(g, { age: 'Senior', needs: ['Warmth'] });
  for (const g of elders.slice(8, 20)) g.age = 'Senior';

  // Meals for the 397 confirmed guests: 219 vegetarian, 122 non-vegetarian, 37 Jain, 15 vegan, 4 infant.
  const meals = shuffle([...Array(219).fill('Vegetarian'), ...Array(122).fill('Non-vegetarian'), ...Array(37).fill('Jain'), ...Array(15).fill('Vegan')], rnd);
  let m = 0;
  for (const g of guests) g.meal = g.age === 'Infant' ? 'Infant' : meals[m++];

  const notes = ['Nut allergy', 'Arriving after the pheras', 'Prefers a quiet table', 'Hard of hearing', 'Diabetic, no sweets', 'Lactose intolerant'];
  for (const g of shuffle(guests.filter(g => g.age !== 'Infant'), rnd).slice(0, 18)) g.notes = notes[Math.floor(rnd() * notes.length)];

  // F112, the Sharmas: three pending vegetarian guests. Riya needs warmth and a wheelchair.
  families.push({ id: 'F112', name: 'Sharma', side: 'Groom' });
  const sharma = { familyId: 'F112', side: 'Groom', relation: "Groom's cousin", rsvp: 'Pending', meal: 'Vegetarian', notes: '' };
  guests.push({ ...sharma, id: 'G398', name: 'Riya Sharma', age: 'Senior', needs: ['Warmth', 'Wheelchair'] });
  guests.push({ ...sharma, id: 'G399', name: 'Nitin Sharma', age: 'Adult', needs: [] });
  guests.push({ ...sharma, id: 'G400', name: 'Pari Sharma', age: 'Child', needs: [] });
  return { synthetic: true, purpose: 'QA harness reference data only. Exclude from product runtime and model input.',
    columns: COLUMNS, families, guests };
}

export const row = g => [g.id, g.name, g.familyId, g.side, g.relation, g.age, g.rsvp, g.meal, g.needs.join('; '), g.notes];

// The counts every import of this roster must reproduce.
export function counts(roster) {
  const confirmed = roster.guests.filter(g => g.rsvp === 'Confirmed');
  const tally = list => list.reduce((acc, g) => ({ ...acc, [g.meal]: (acc[g.meal] || 0) + 1 }), {});
  return {
    guests: roster.guests.length, families: new Set(roster.guests.map(g => g.familyId)).size,
    bride: roster.guests.filter(g => g.side === 'Bride').length, groom: roster.guests.filter(g => g.side === 'Groom').length,
    confirmed: confirmed.length, pending: roster.guests.filter(g => g.rsvp === 'Pending').length,
    meals: tally(confirmed), mealsAfterF112: tally(roster.guests),
    wheelchairs: confirmed.filter(g => g.needs.includes('Wheelchair')).length,
    wheelchairsAfterF112: roster.guests.filter(g => g.needs.includes('Wheelchair')).length,
    highchairs: roster.guests.filter(g => g.needs.includes('Highchair')).length,
  };
}
