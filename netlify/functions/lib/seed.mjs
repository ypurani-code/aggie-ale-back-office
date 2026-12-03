/**
 * A month of FAKE sample history so every screen and report has something to show.
 * Demo staff have known PINs (in the README and the team doc). Owners can clear it
 * from Admin → Data before real use.
 */
import { randomBytes } from 'node:crypto';
import { emptyDb, hashPin, iso, localMidnight, localDate, round2, log, ACTIONS, UserError, clean } from './core.mjs';

const DAY = 86400000;
export const DEMO_STAFF = [
  ['Blake Harris', 'Owner', '1101'], ['Garrett Muehlstein', 'Owner', '1102'], ['Eka Ogorodnik', 'Owner', '1103'],
  ['Jordyn Lo Porto', 'Owner', '1104'], ['Yash Purani', 'Owner', '1105'],
  ['Maria Gonzalez', 'Shift lead', '2201'], ['Devon Carter', 'Shift lead', '2202'],
  ['Priya Shah', 'Staff', '3301'], ['Jake Miller', 'Staff', '3302'], ['Hannah Kim', 'Staff', '3303'],
  ['Luis Ortega', 'Staff', '3304'], ['Ava Brooks', 'Staff', '3305']
];

const SAMPLE_ITEMS = [
  ['House IPA, 1/2 bbl keg', 'Beer', 'keg', 185, 6, 3, 'Brazos Valley Beverage'],
  ['Light lager, 1/2 bbl keg', 'Beer', 'keg', 140, 6, 3, 'Brazos Valley Beverage'],
  ['Hefeweizen, 1/2 bbl keg', 'Beer', 'keg', 170, 4, 2, 'Brazos Valley Beverage'],
  ['Amber ale, 1/2 bbl keg', 'Beer', 'keg', 165, 4, 2, 'Brazos Valley Beverage'],
  ['Stout, 1/6 bbl keg', 'Beer', 'keg', 95, 4, 2, 'Lone Star Craft Distributing'],
  ['Seasonal, 1/6 bbl keg', 'Beer', 'keg', 99, 4, 2, 'Lone Star Craft Distributing'],
  ['Sour ale, 1/6 bbl keg', 'Beer', 'keg', 110, 3, 1, 'Lone Star Craft Distributing'],
  ['Craft cans, case of 24', 'Beer', 'case', 42, 30, 12, 'Lone Star Craft Distributing'],
  ['Domestic bottles, case of 24', 'Beer', 'case', 28, 25, 10, 'Brazos Valley Beverage'],
  ['Hard cider, case of 24', 'Beer', 'case', 45, 12, 5, 'Lone Star Craft Distributing'],
  ['Hard seltzer, case of 24', 'Beer', 'case', 38, 15, 6, 'Brazos Valley Beverage'],
  ['House red wine, case of 12', 'Beer', 'case', 96, 6, 2, 'Aggieland Wine Co.'],
  ['Soft pretzels, case of 50', 'Food', 'case', 34, 8, 3, 'Gulf Coast Foodservice'],
  ['Frozen pizzas, case of 12', 'Food', 'case', 48, 10, 4, 'Gulf Coast Foodservice'],
  ['Popcorn kernels, 50 lb bag', 'Food', 'bag', 55, 4, 1, 'Gulf Coast Foodservice'],
  ['Nacho chips, case', 'Food', 'case', 29, 8, 3, 'Gulf Coast Foodservice'],
  ['Queso, case of 6 cans', 'Food', 'case', 41, 6, 2, 'Gulf Coast Foodservice'],
  ['Candy and snacks, mixed case', 'Food', 'case', 36, 6, 2, 'Gulf Coast Foodservice'],
  ['16 oz cups, sleeve of 1,000', 'Supplies', 'sleeve', 62, 6, 2, 'Brazos Restaurant Supply'],
  ['Napkins, case', 'Supplies', 'case', 24, 6, 2, 'Brazos Restaurant Supply'],
  ['CO2 tank, 20 lb', 'Supplies', 'tank', 38, 6, 2, 'Airgas College Station'],
  ['Line cleaner, gallon', 'Supplies', 'gallon', 31, 4, 1, 'Brazos Restaurant Supply'],
  ['Pint glasses, case of 24', 'Supplies', 'case', 54, 8, 3, 'Brazos Restaurant Supply'],
  ['Take-home package boxes, pack of 25', 'Packages', 'pack', 45, 6, 2, 'Uline'],
  ['Retail games for take-home packages', 'Packages', 'game', 24, 200, 60, 'Alliance Game Distributors'],
  ['Premium games for sale', 'Packages', 'game', 58, 40, 10, 'Alliance Game Distributors'],
  ['Card sleeves and replacement parts kit', 'Packages', 'kit', 18, 15, 5, 'Alliance Game Distributors']
];

const SAMPLE_GAMES = [
  ['Codenames', 2, 8, 15, 'P1', 25, 3, 9], ['Catan', 3, 4, 90, 'S1', 55, 2, 7], ['Ticket to Ride', 2, 5, 60, 'S1', 55, 2, 7],
  ['Jenga', 1, 8, 20, 'D1', 18, 2, 6], ['Uno', 2, 10, 20, 'C1', 10, 2, 6], ['Exploding Kittens', 2, 5, 15, 'C1', 20, 2, 7],
  ['Wavelength', 2, 12, 45, 'P1', 35, 2, 7], ['Sushi Go!', 2, 5, 15, 'C2', 12, 2, 6], ['Azul', 2, 4, 40, 'F1', 40, 2, 6],
  ['Splendor', 2, 4, 30, 'F1', 40, 1, 5], ['Wingspan', 1, 5, 60, 'S2', 65, 1, 5], ['Carcassonne', 2, 5, 35, 'F2', 35, 1, 4],
  ['Pandemic', 2, 4, 45, 'S2', 45, 1, 4], ['Dixit', 3, 8, 30, 'P2', 35, 1, 4], ['Scrabble', 2, 4, 90, 'C3', 25, 1, 2],
  ['7 Wonders', 3, 7, 30, 'S3', 55, 1, 3], ['King of Tokyo', 2, 6, 30, 'F2', 40, 1, 5], ['Love Letter', 2, 6, 20, 'C2', 12, 1, 3],
  ['Coup', 2, 6, 15, 'C2', 15, 1, 4], ['The Resistance: Avalon', 5, 10, 30, 'P2', 20, 1, 4], ['Telestrations', 4, 8, 30, 'P2', 30, 1, 5],
  ['Just One', 3, 7, 20, 'P1', 25, 1, 5], ['Decrypto', 3, 8, 45, 'P3', 25, 1, 3], ['Hanabi', 2, 5, 25, 'C3', 12, 1, 2],
  ['Patchwork', 2, 2, 30, 'T1', 30, 1, 3], ['Jaipur', 2, 2, 30, 'T1', 25, 1, 3], ['Lost Cities', 2, 2, 30, 'T1', 20, 1, 2],
  ['Kingdomino', 2, 4, 15, 'F3', 20, 1, 3], ['Cascadia', 1, 4, 45, 'S3', 45, 1, 3], ['Everdell', 1, 4, 80, 'S4', 70, 1, 2],
  ['Terraforming Mars', 1, 5, 120, 'S4', 70, 1, 1], ['Dominion', 2, 4, 30, 'S3', 45, 1, 2], ['Small World', 2, 5, 80, 'S4', 55, 1, 2],
  ['Betrayal at House on the Hill', 3, 6, 60, 'S5', 50, 1, 3], ['Blokus', 2, 4, 20, 'F3', 25, 1, 2], ['Qwirkle', 2, 4, 45, 'F3', 30, 1, 2],
  ['Monopoly Deal', 2, 5, 15, 'C1', 8, 1, 3], ['Clue', 2, 6, 45, 'C3', 25, 1, 2], ['Chess', 2, 2, 30, 'T2', 25, 1, 1],
  ['Connect 4', 2, 2, 10, 'D1', 15, 1, 1], ['Taboo', 4, 10, 30, 'P3', 25, 1, 3], ['Pictionary', 3, 16, 60, 'P3', 25, 1, 2],
  ['Trivial Pursuit', 2, 6, 90, 'C3', 30, 1, 1], ['Mysterium', 2, 7, 45, 'S5', 50, 1, 2], ['Root', 2, 4, 90, 'S5', 60, 1, 1],
  ['Sagrada', 1, 4, 40, 'F4', 40, 1, 2], ['The Quacks of Quedlinburg', 2, 4, 45, 'F4', 50, 1, 2], ['Point Salad', 2, 6, 15, 'C2', 15, 1, 2],
  ['Skull', 3, 6, 30, 'C4', 20, 1, 2], ['Camel Up', 3, 8, 30, 'F4', 40, 1, 2], ['Spot It!', 2, 8, 10, 'D1', 12, 1, 2],
  ['Mancala', 2, 2, 15, 'T2', 15, 1, 1], ['Backgammon', 2, 2, 30, 'T2', 30, 1, 1], ['Cards, standard deck', 1, 8, 30, 'D1', 5, 2, 2]
];

const GUESTS = ['Sam', 'Alex', 'Jordan', 'Taylor', 'Chris', 'Morgan', 'Riley', 'Casey', 'Avery', 'Jamie', 'Drew', 'Logan',
  'Mia', 'Noah', 'Emma', 'Liam', 'Sofia', 'Ethan', 'Isabella', 'Mason', 'Olivia', 'Lucas', 'Chloe', 'Aiden', 'Grace',
  'Diego', 'Zoe', 'Caleb', 'Nora', 'Owen', 'Lily', 'Ryan', 'Maya', 'Tyler', 'Ella', 'Kevin', 'Anna', 'Marcus', 'Leah', 'Ben'];

const PROBLEMS = [
  [{ what: 'cards', qty: 3 }], [{ what: 'dice', qty: 1 }], [{ what: 'rule book', qty: 1 }], [{ what: 'player tokens', qty: 2 }], [{ what: 'score pad', qty: 1 }]
];

function rng(seed) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export function makeStaff() {
  return DEMO_STAFF.map(([name, role, pin]) => { const salt = randomBytes(12).toString('hex'); return { name, role, salt, hash: hashPin(pin, salt), active: true, fails: 0, lockedUntil: 0 }; });
}

export function sampleDb(nowMs) {
  const db = emptyDb();
  db.sample = true;
  db.staff = makeStaff();
  const R = rng(20261203);
  const pick = (a) => a[Math.floor(R() * a.length)];
  const between = (a, b) => a + R() * (b - a);
  const logs = [];
  const L = (t, staff, action, detail) => logs.push({ t: iso(t), staff, action, detail });
  const leads = ['Maria Gonzalez', 'Devon Carter'];
  const crew = ['Priya Shah', 'Jake Miller', 'Hannah Kim', 'Luis Ortega', 'Ava Brooks'];
  const today = localMidnight(nowMs);
  const at = (dayMs, hours) => dayMs + hours * 3600000;
  const DAYS = 28;

  const games = [], weights = [];
  SAMPLE_GAMES.forEach((g) => {
    for (let c = 0; c < g[6]; c++) {
      games.push({ id: 'G-' + String(games.length + 1).padStart(3, '0'), title: g[0], minP: g[1], maxP: g[2], minutes: g[3], shelf: g[4], value: g[5],
                   status: 'Available', times: 0, last: '', notes: '', busyUntil: 0 });
      weights.push(g[7]);
    }
  });
  const pickGame = (t) => {
    let total = 0; const cand = [];
    games.forEach((g, i) => { if (g.busyUntil <= t && g.status === 'Available') { cand.push(i); total += weights[i]; } });
    let x = R() * total;
    for (const k of cand) { x -= weights[k]; if (x <= 0) return games[k]; }
    return cand.length ? games[cand[cand.length - 1]] : null;
  };

  const checkouts = [], issues = [];
  let seq = 0;
  const addCheckout = (g, outT, backT, outBy, backBy, problem) => {
    seq++;
    const c = { id: 'C-' + String(seq).padStart(3, '0'), gameId: g.id, title: g.title, guest: pick(GUESTS), table: String(1 + Math.floor(R() * 14)),
                idHeld: R() < 0.92, outAt: iso(outT), outBy, backAt: backT ? iso(backT) : '', backBy: backT ? backBy : '',
                complete: backT ? (problem ? 'No' : 'Yes') : '', note: '', status: backT ? 'Returned' : 'Out', voidReason: '', issueId: '' };
    g.times++; g.last = iso(outT); g.busyUntil = backT || Infinity;
    L(outT, outBy, 'Checked out', g.id + ' ' + g.title + ' to ' + c.guest + ', table ' + c.table);
    checkouts.push(c);
    return c;
  };

  for (let d = DAYS; d >= 1; d--) {
    const day = today - d * DAY;
    const dow = new Date(day + 12 * 3600000).getUTCDay();
    const weekend = dow === 5 || dow === 6;
    const open = at(day, 16), close = at(day, weekend ? 24 : 22);
    const lead = leads[d % 2], team = [lead, crew[d % 5], crew[(d + 2) % 5]];
    if (weekend) team.push(crew[(d + 3) % 5]);
    const n = Math.round(weekend ? between(15, 22) : between(6, 11));
    const times = [];
    for (let k = 0; k < n; k++) times.push(between(open, close - 45 * 60000));
    times.sort((a, b) => a - b).forEach((t) => {
      const g = pickGame(t); if (!g) return;
      const back = Math.min(t + Math.max(20, g.minutes + between(-5, 50)) * 60000, close + 10 * 60000);
      const problem = R() < 0.035 ? pick(PROBLEMS) : null;
      const backBy = pick(team);
      const c = addCheckout(g, t, back, pick(team), backBy, problem);
      if (problem) {
        const playable = problem[0].what !== 'rule book' && R() < 0.5;
        const fixT = back + between(14, 40) * 3600000;
        const res = problem[0].what === 'rule book' ? ['Fixed', 'Printed the rules from the publisher site', 0]
          : R() < 0.4 ? ['Found', 'Found under table ' + c.table + ' at close', 0] : ['Fixed', 'Replaced from the parts kit', 4];
        const id = 'P-' + String(issues.length + 1).padStart(3, '0');
        const summary = 'Missing: ' + problem.map((p) => (p.qty > 1 ? p.qty + ' × ' : '') + p.what).join(', ');
        issues.push({ id, gameId: g.id, title: g.title, checkoutId: c.id, guest: c.guest, table: c.table, reportedAt: iso(back), reportedBy: backBy,
                      kind: 'Missing', pieces: problem, detail: '', playable, status: 'Resolved', resolution: res[0], resolvedAt: iso(fixT), resolvedBy: lead, cost: res[2], orderId: '',
                      history: [{ t: iso(back), staff: backBy, action: 'Reported', note: 'At check-in from table ' + c.table + ' (' + c.guest + ')' + (playable ? '; still playable' : '; set aside') },
                                { t: iso(fixT), staff: lead, action: res[0], note: res[1] }] });
        c.note = summary; c.issueId = id;
        L(back, backBy, 'Checked in', g.id + ' ' + g.title + ' (' + summary + ')');
        L(fixT, lead, 'Problem ' + id, g.id + ' ' + g.title + ': ' + res[0].toLowerCase() + ' (' + res[1] + ')');
        if (!playable) g.busyUntil = fixT;
      } else L(back, backBy, 'Checked in', g.id + ' ' + g.title);
    });
  }

  // Tonight: games out now, one of them overdue.
  const tonight = ['Devon Carter', 'Priya Shah', 'Jake Miller'];
  [[260, 205], [190, 120], [214, 0], [95, 0], [52, 0], [24, 0], [8, 0]].forEach(([outAgo, backAgo]) => {
    const outT = nowMs - outAgo * 60000;
    const g = pickGame(outT); if (!g) return;
    const backT = backAgo ? nowMs - backAgo * 60000 : 0;
    addCheckout(g, outT, backT, pick(tonight), backT ? pick(tonight) : '', null);
    if (!backT) g.status = 'Out';
    else L(backT, pick(tonight), 'Checked in', g.id + ' ' + g.title);
  });

  // Inventory: Friday orders, Monday deliveries received against them, Sunday counts, waste.
  const items = SAMPLE_ITEMS.map((it, i) => ({ id: 'I-' + String(i + 1).padStart(3, '0'), name: it[0], category: it[1], unit: it[2], cost: it[3],
                                                par: it[4], rp: it[5], vendor: it[6], onHand: it[4], active: true }));
  const backordered = { 'Seasonal, 1/6 bbl keg': 1, 'Soft pretzels, case of 50': 1, 'CO2 tank, 20 lb': 1 };
  const moves = [], orders = [];
  let po = 0;
  const M = (t, staff, it, type, change, note, orderId) => {
    it.onHand = round2(it.onHand + change);
    moves.push({ t: iso(t), staff, itemId: it.id, item: it.name, type, qty: change, after: it.onHand, cost: it.cost, value: round2(change * it.cost), note, orderId: orderId || '' });
  };
  const wasteReasons = { Beer: ['Kicked or foamed keg', 'Spill', 'Broken', 'Comped'], Food: ['Expired', 'Dropped', 'Comped'], Supplies: ['Broken'], Packages: ['Damaged in storage'] };
  let pending = null;
  for (let d = DAYS; d >= 0; d--) {
    const dayT = today - d * DAY;
    const dw = new Date(dayT + 12 * 3600000).getUTCDay();
    if (dw === 0 && d > 0) {
      const counter = leads[d % 2];
      items.forEach((it) => {
        let actual = Math.max(0, Math.round(it.onHand - it.par * between(0.35, 0.75)));
        if (backordered[it.name] && d <= 7) actual = Math.max(0, it.rp - 1);
        const diff = actual - it.onHand;
        if (diff !== 0) M(at(dayT, 23), counter, it, 'Count', diff, 'Count variance');
      });
      L(at(dayT, 23) + 60000, counter, 'Submitted count', items.length + ' items counted');
    }
    if (dw === 5 && d > 2) {
      // Friday: the shift lead orders what the weekend will use, for Monday delivery.
      po++;
      const p = 'PO-' + String(po).padStart(4, '0'), placedAt = at(dayT, 15);
      pending = { po: p, lines: [] };
      items.forEach((it) => {
        const q = Math.max(0, Math.ceil(it.par - it.onHand + it.par * 0.5));
        if (q <= 0) return;
        const o = { id: 'O-' + String(orders.length + 1).padStart(3, '0'), po: p, kind: 'stock', itemId: it.id, item: it.name, unit: it.unit, vendor: it.vendor,
                    qty: q, unitCost: it.cost, expected: localDate(at(dayT + 3 * DAY, 12)), orderedAt: iso(placedAt), orderedBy: 'Maria Gonzalez', note: '',
                    status: 'Ordered', received: 0, receipts: [], closedAt: '', closeNote: '', issueId: '', game: null };
        orders.push(o); pending.lines.push(o);
      });
      L(placedAt, 'Maria Gonzalez', 'Placed order', p + ': ' + pending.lines.length + ' items for Monday');
    }
    if (dw === 1 && pending) {
      const last = d < 7;
      pending.lines.forEach((o) => {
        const it = items.find((x) => x.id === o.itemId);
        if (last && backordered[it.name]) return;
        const q = o.qty, t = at(dayT, 14) + R() * 3600000;
        M(t, 'Maria Gonzalez', it, 'Receive', q, o.po, o.id);
        Object.assign(o, { received: q, status: 'Received', closedAt: iso(t), receipts: [{ t: iso(t), staff: 'Maria Gonzalez', qty: q, note: '' }] });
      });
      L(at(dayT, 14.5), 'Maria Gonzalez', 'Received order', pending.po + ' delivered' + (last ? ' (3 lines backordered)' : ''));
      pending = last ? pending : null;
    }
    if (R() < 0.45 && d > 0) {
      const wi = items[Math.floor(R() * 18)];
      if (wi.onHand >= 1) {
        const who = pick(crew.concat(leads)), why = pick(wasteReasons[wi.category]);
        M(at(dayT, between(17, 22)), who, wi, 'Waste', -1, why);
        L(at(dayT, 22), who, 'Logged waste', wi.name + ': -1 ' + wi.unit + ' (' + why + ')');
      }
    }
  }
  // The three backordered lines are still open; the pretzels came in short.
  orders.filter((o) => o.status === 'Ordered').forEach((o) => {
    const it = items.find((x) => x.id === o.itemId);
    if (it.name.startsWith('Soft pretzels')) {
      const q = Math.max(1, Math.floor(o.qty / 2)), t = nowMs - 26 * 3600000;
      M(t, 'Devon Carter', it, 'Receive', q, o.po + ': only half came', o.id);
      Object.assign(o, { received: q, status: 'Partly received', receipts: [{ t: iso(t), staff: 'Devon Carter', qty: q, note: 'Only half came; rest on the next truck' }], expected: localDate(nowMs + DAY) });
      L(t, 'Devon Carter', 'Received order', o.id + ' ' + it.name + ': +' + q + ' of ' + o.qty + ' case (' + round2(o.qty - q) + ' still to come)');
    } else if (it.name.startsWith('Seasonal')) {
      o.expected = localDate(nowMs + 1 * DAY); o.note = 'Distributor backordered it until Thursday';
    } else {
      o.expected = localDate(nowMs);
    }
  });

  // Wednesday spot count: a few fast movers are now at or below their reorder point with nothing on order.
  ['Light lager, 1/2 bbl keg', 'Hard seltzer, case of 24', 'Napkins, case', 'Nacho chips, case'].forEach((n, k) => {
    const it = items.find((x) => x.name === n);
    const target = Math.max(0, it.rp - (k % 2));
    if (it.onHand > target) M(nowMs - 22 * 3600000, 'Devon Carter', it, 'Count', round2(target - it.onHand), 'Mid-week spot count');
  });
  L(nowMs - 22 * 3600000, 'Devon Carter', 'Submitted count', '4 items counted, 4 adjusted (mid-week spot count)');

  // Today: two open problems that show the fix-it workflow.
  const broken = games.find((g) => g.status === 'Available' && g.title === 'Catan') || games.find((g) => g.status === 'Available');
  const pid = () => 'P-' + String(issues.length + 1).padStart(3, '0');
  const catanCo = checkouts.filter((c) => c.gameId === broken.id && c.status === 'Returned').pop();
  const catanT = catanCo ? Date.parse(catanCo.backAt) : nowMs - 30 * 3600000;
  const partOrder = { id: 'O-' + String(orders.length + 1).padStart(3, '0'), po: '', kind: 'part', itemId: '', item: broken.title + ': 2 red roads and the robber', unit: 'set', vendor: 'Catan Studio replacement parts',
                      qty: 1, unitCost: 6, expected: localDate(nowMs + 4 * DAY), orderedAt: iso(nowMs - 20 * 3600000), orderedBy: 'Maria Gonzalez', note: 'Free parts request, $6 shipping',
                      status: 'Ordered', received: 0, receipts: [], closedAt: '', closeNote: '', issueId: '', game: null };
  const catan = { id: pid(), gameId: broken.id, title: broken.title, checkoutId: catanCo ? catanCo.id : '', guest: catanCo ? catanCo.guest : '', table: catanCo ? catanCo.table : '',
                  reportedAt: iso(catanT), reportedBy: catanCo ? catanCo.backBy : 'Priya Shah', kind: 'Missing', pieces: [{ what: 'red roads', qty: 2 }, { what: 'robber', qty: 1 }],
                  detail: 'Box was crushed on one corner too', playable: false, status: 'Part ordered', resolution: '', resolvedAt: '', resolvedBy: '', cost: 0, orderId: partOrder.id,
                  history: [{ t: iso(catanT), staff: catanCo ? catanCo.backBy : 'Priya Shah', action: 'Reported', note: 'At check-in' + (catanCo ? ' from table ' + catanCo.table + ' (' + catanCo.guest + ')' : '') + '; set aside' },
                            { t: iso(catanT + 3600000), staff: 'Priya Shah', action: 'Searching', note: 'Checked under tables 1 to 14 and the lost and found' },
                            { t: iso(nowMs - 20 * 3600000), staff: 'Maria Gonzalez', action: 'Part ordered', note: '2 red roads and the robber from Catan Studio replacement parts (' + partOrder.id + ')' }] };
  partOrder.issueId = catan.id;
  if (catanCo) { catanCo.complete = 'No'; catanCo.note = 'Missing: 2 × red roads, robber'; catanCo.issueId = catan.id; }
  issues.push(catan); orders.push(partOrder);
  broken.status = 'Repair'; broken.notes = 'Missing: 2 × red roads, robber';
  L(catanT, catan.reportedBy, 'Reported a problem', broken.id + ' Catan: missing 2 red roads and the robber');
  L(nowMs - 20 * 3600000, 'Maria Gonzalez', 'Problem ' + catan.id, broken.id + ' Catan: ordered a replacement part');

  const cn = games.find((g) => g.status === 'Available' && g.title === 'Codenames');
  if (cn) {
    const t = nowMs - 75 * 60000;
    issues.push({ id: pid(), gameId: cn.id, title: cn.title, checkoutId: '', guest: '', table: '', reportedAt: iso(t), reportedBy: 'Jake Miller', kind: 'Missing',
                  pieces: [{ what: 'word cards', qty: 3 }], detail: 'Still 397 cards, fine to play', playable: true, status: 'Searching', resolution: '', resolvedAt: '', resolvedBy: '', cost: 0, orderId: '',
                  history: [{ t: iso(t), staff: 'Jake Miller', action: 'Reported', note: 'Found on the shelf; still playable' }, { t: iso(t + 10 * 60000), staff: 'Jake Miller', action: 'Searching', note: 'Checking the league table bin' }] });
    cn.notes = 'Missing: 3 × word cards';
    L(t, 'Jake Miller', 'Reported a problem', cn.id + ' Codenames: missing 3 word cards (still playable)');
  }

  // Scale game replacement values so the sample total lands just inside the escrow tolerance.
  const itemValue = items.reduce((s, it) => s + it.onHand * it.cost, 0);
  const libValue = games.reduce((s, g) => s + g.value, 0);
  const wanted = 22000 - 240 - itemValue;
  if (wanted > libValue) { const f = Math.min(1.8, wanted / libValue); games.forEach((g) => { g.value = Math.round(g.value * f); }); }

  db.notes = [
    [nowMs - 52 * 3600000, 'Maria Gonzalez', 'Seasonal 1/6 kegs are backordered until Thursday; it shows as On order in Inventory. Push the stout instead.'],
    [nowMs - 28 * 3600000, 'Devon Carter', 'League night Tuesday: hold tables 8 to 12 from 6:30. Codenames copies G-001 to G-003 stay at the league table.'],
    [nowMs - 26 * 3600000, 'Devon Carter', 'Pretzel delivery came in half short. The rest is due tomorrow, still open on the order.'],
    [nowMs - 20 * 3600000, 'Hannah Kim', 'Tap 3 foaming again at close. Logged one keg as waste. Needs a look before the weekend.']
  ].map(([t, staff, note]) => ({ t: iso(t), staff, note }));

  db.items = items;
  db.games = games.map(({ busyUntil, ...g }) => g);
  db.checkouts = checkouts.sort((a, b) => a.outAt.localeCompare(b.outAt));
  db.movements = moves.sort((a, b) => a.t.localeCompare(b.t));
  db.orders = orders;
  db.issues = issues.sort((a, b) => a.reportedAt.localeCompare(b.reportedAt));
  db.log = logs.filter((l) => Date.parse(l.t) <= nowMs).sort((a, b) => a.t.localeCompare(b.t));
  db.log.push({ t: iso(nowMs), staff: 'Setup', action: 'Created', detail: 'Back office with sample data (fake)' });
  return db;
}

/** Owners: start over with sample data, or clear it and keep staff and settings. */
export function resetData(db, now, me, a) {
  if (clean(a.confirm, 20).toUpperCase() !== 'RESET') throw new UserError('Type RESET to confirm.');
  const keepStaff = db.staff, keepSettings = db.settings;
  let fresh;
  if (a.mode === 'sample') { fresh = sampleDb(now); fresh.staff = keepStaff; }
  else if (a.mode === 'blank') { fresh = Object.assign(sampleDb(now), { sample: false, items: [], games: [], checkouts: [], movements: [], orders: [], issues: [], notes: [], log: [] }); fresh.staff = keepStaff; }
  else throw new UserError('Pick what to reset.');
  fresh.settings = keepSettings;
  fresh.sessions = db.sessions;
  Object.keys(db).forEach((k) => delete db[k]);
  Object.assign(db, fresh);
  log(db, now, me.name, 'Reset data', a.mode === 'sample' ? 'Reloaded the sample data' : 'Cleared all sample items, games and history');
  return a.mode === 'sample' ? 'reloaded the sample data' : 'cleared the sample data';
}
ACTIONS.resetData = [3, resetData, true];
