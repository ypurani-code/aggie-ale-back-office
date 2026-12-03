// End-to-end tests of the API against a local Netlify Blobs server. Run: npm test
import assert from 'node:assert/strict';
import { start } from './harness.mjs';

const { server, api } = await start();
let passed = 0;
const t = async (name, fn) => { try { await fn(); passed++; console.log('  ok  ', name); } catch (e) { console.log('  FAIL', name, '\n      ', e.message); process.exitCode = 1; } };
const ok = (r) => { assert.equal(r.status, 200, r.error); return r; };
const err = (r, re, status) => { assert.ok(r.error, 'expected an error'); if (re) assert.match(r.error, re); if (status) assert.equal(r.status, status); };
const timings = {};
const timed = async (label, p) => { const t0 = performance.now(); const r = await p; (timings[label] = timings[label] || []).push(performance.now() - t0); return r; };

await api('staffNames'); // first load creates the sample data
const tok = {};
for (const [n, pin] of [['Priya Shah', '3301'], ['Maria Gonzalez', '2201'], ['Yash Purani', '1105'], ['Jake Miller', '3302']]) tok[n] = ok(await api('login', { name: n, pin })).data.token;
const staff = tok['Priya Shah'], lead = tok['Maria Gonzalez'], owner = tok['Yash Purani'], staff2 = tok['Jake Miller'];
const boot = async (who = lead) => ok(await api('bootstrap', {}, who)).data;

console.log('Sign-in');
await t('staff list puts nobody\'s PIN on the wire', async () => {
  const r = ok(await api('staffNames'));
  assert.ok(r.data.length === 12 && r.data.every((s) => !('hash' in s) && !('salt' in s)));
});
await t('wrong PIN counts down and then locks', async () => {
  for (let i = 4; i >= 1; i--) err(await api('login', { name: 'Ava Brooks', pin: '0000' }), new RegExp(i + ' tr'));
  err(await api('login', { name: 'Ava Brooks', pin: '0000' }), /Locked/);
  err(await api('login', { name: 'Ava Brooks', pin: '3305' }), /Too many/, 429);
});
await t('bad or missing token is signed out', async () => { err(await api('bootstrap', {}, 'x'.repeat(30)), /SIGNED_OUT/, 401); });
await t('staff cannot open reports or place orders', async () => {
  err(await api('reports', {}, staff), /cannot/, 403);
  err(await api('placeOrder', { lines: [] }, staff), /cannot/, 403);
});

console.log('Feedback 1: an order shows as ordered right away, on every device');
let orderedItem;
await t('needs-ordering items exist in the sample', async () => {
  const b = await boot();
  orderedItem = b.items.find((i) => i.needsOrder);
  assert.ok(orderedItem, 'no item needs ordering');
});
await t('placing an order flips the item to On order in the reply itself', async () => {
  const r = ok(await timed('placeOrder', api('placeOrder', { lines: [{ itemId: orderedItem.id, qty: 4 }], expected: '2026-12-07', note: 'Called rep' }, lead)));
  const it = r.data.items.find((i) => i.id === orderedItem.id);
  assert.equal(it.onOrder, 4); assert.equal(it.needsOrder, false); assert.equal(it.due, '2026-12-07');
  const o = r.data.orders.find((x) => x.itemId === orderedItem.id && x.status === 'Ordered');
  assert.equal(o.orderedBy, 'Maria Gonzalez'); assert.match(o.po, /^PO-\d{4}$/);
});
await t('another device sees it on its next sync', async () => {
  const b = await boot(staff);
  assert.equal(b.items.find((i) => i.id === orderedItem.id).onOrder, 4);
});
await t('ordering the same item twice is blocked unless "extra"', async () => {
  err(await api('placeOrder', { lines: [{ itemId: orderedItem.id, qty: 1 }] }, lead), /already on order/, 409);
});
await t('staff receive a short delivery; the order stays open for the rest', async () => {
  const b = await boot(staff);
  const o = b.orders.find((x) => x.itemId === orderedItem.id && x.status === 'Ordered');
  const before = b.items.find((i) => i.id === orderedItem.id).onHand;
  const r = ok(await timed('receiveOrder', api('receiveOrder', { orderId: o.id, qty: 3, note: 'Invoice 1234' }, staff)));
  const o2 = r.data.orders.find((x) => x.id === o.id), it = r.data.items.find((i) => i.id === orderedItem.id);
  assert.equal(o2.status, 'Partly received'); assert.equal(o2.remaining, 1); assert.equal(it.onHand, before + 3); assert.equal(it.onOrder, 1);
  const r2 = ok(await api('receiveOrder', { orderId: o.id, qty: 1 }, staff2));
  assert.equal(r2.data.orders.find((x) => x.id === o.id).status, 'Received');
  err(await api('receiveOrder', { orderId: o.id, qty: 1 }, staff), /already received/, 409);
});
await t('closing short records the gap for the owners', async () => {
  const it = (await boot()).items.find((i) => i.needsOrder) || orderedItem;
  ok(await api('placeOrder', { lines: [{ itemId: it.id, qty: 6 }], expected: '2026-12-01', extra: true }, lead));
  const o = (await boot()).orders.find((x) => x.itemId === it.id && x.status === 'Ordered');
  const r = ok(await api('receiveOrder', { orderId: o.id, qty: 4, closeShort: true, note: 'rest discontinued' }, lead));
  assert.match(r.data.orders.find((x) => x.id === o.id).closeNote, /Closed short by 2/);
  const rep = ok(await api('reports', { days: 7 }, owner)).data;
  assert.ok(rep.orders.shorts.some((x) => x.id === o.id));
});
await t('late orders show in reports', async () => {
  const rep = ok(await api('reports', { days: 30 }, owner)).data;
  assert.ok(Array.isArray(rep.orders.late) && rep.orders.byVendor.length > 0);
});
await t('leads can move a date or cancel with a reason', async () => {
  const o = (await boot()).orders.find((x) => x.kind === 'stock' && x.status === 'Ordered');
  ok(await api('updateOrder', { orderId: o.id, expected: '2026-12-09', note: 'Vendor says Wednesday' }, lead));
  err(await api('updateOrder', { orderId: o.id, cancel: true }, lead), /why/);
});

console.log('Feedback 3: missing pieces are tracked and fixed');
let issueId, gameId;
await t('check-in with missing pieces opens a detailed report tied to the table', async () => {
  const b = await boot(staff);
  const co = b.open[0]; gameId = co.gameId;
  err(await api('checkin', { checkoutId: co.id, piecesComplete: false, pieces: [] }, staff), /missing or damaged/);
  const r = ok(await timed('checkin', api('checkin', { checkoutId: co.id, piecesComplete: false, kind: 'Missing', pieces: [{ what: 'green meeples', qty: 2 }, { what: 'score pad', qty: 1 }], detail: 'Box lid torn', playable: true }, staff)));
  const x = r.data.issues.find((i) => i.gameId === gameId && i.status === 'Open');
  issueId = x.id;
  assert.equal(x.table, co.table); assert.equal(x.guest, co.guest); assert.equal(x.outBy, co.outBy);
  assert.equal(x.pieces.length, 2); assert.equal(x.playable, true);
  const g = r.data.games.find((y) => y.id === gameId);
  assert.equal(g.status, 'Available'); assert.match(g.issue.summary, /2 × green meeples/);
});
await t('a playable game can still be checked out, an unplayable one cannot', async () => {
  ok(await api('checkout', { gameId, guest: 'Sam', table: '4', idHeld: true }, staff));
  const co = (await boot(staff)).open.find((o) => o.gameId === gameId);
  ok(await api('checkin', { checkoutId: co.id, piecesComplete: true }, staff));
  ok(await api('issueAction', { issueId, action: 'playable', playable: false }, lead));
  err(await api('checkout', { gameId, guest: 'Sam', table: '4' }, staff), /set aside/, 409);
});
await t('staff can mark searching and add updates, but not order parts', async () => {
  ok(await api('issueAction', { issueId, action: 'searching', note: 'Lost and found' }, staff));
  ok(await api('issueAction', { issueId, action: 'note', note: 'Asked the closing crew' }, staff));
  err(await api('issueAction', { issueId, action: 'orderPart', what: 'x', vendor: 'y' }, staff), /Ask a shift lead/, 403);
});
await t('ordering a part creates an order linked to the report', async () => {
  const r = ok(await api('issueAction', { issueId, action: 'orderPart', what: '2 green meeples', vendor: 'Publisher parts', cost: 5, expected: '2026-12-10' }, lead));
  const x = r.data.issues.find((i) => i.id === issueId), o = r.data.orders.find((y) => y.id === x.orderId);
  assert.equal(x.status, 'Part ordered'); assert.equal(o.kind, 'part'); assert.equal(o.issueId, issueId);
});
await t('receiving the part moves the report to "Part arrived"; fixing closes it and frees the game', async () => {
  const x = (await boot()).issues.find((i) => i.id === issueId);
  const r = ok(await api('receiveOrder', { orderId: x.orderId, note: 'In the mail' }, staff));
  assert.equal(r.data.issues.find((i) => i.id === issueId).status, 'Part arrived');
  const r2 = ok(await api('issueAction', { issueId, action: 'fixed', note: 'Pieces back in the box', cost: 0 }, lead));
  const x2 = r2.data.issues.find((i) => i.id === issueId);
  assert.equal(x2.status, 'Resolved'); assert.equal(x2.resolution, 'Fixed'); assert.ok(x2.history.length >= 6);
  const g = r2.data.games.find((y) => y.id === gameId);
  assert.equal(g.status, 'Available'); assert.equal(g.issue, null);
});
await t('retire and reorder: the new copy joins the library when received', async () => {
  const b = await boot(staff);
  const g = b.games.find((y) => y.status === 'Available' && !y.issue);
  ok(await api('reportIssue', { gameId: g.id, kind: 'Damaged', pieces: [], detail: 'Board snapped in half', playable: false }, staff));
  const x = (await boot()).issues.find((i) => i.gameId === g.id && i.status === 'Open');
  const r = ok(await api('issueAction', { issueId: x.id, action: 'retire', reorder: true, vendor: 'Alliance Game Distributors', cost: 40, note: 'Beyond repair' }, lead));
  assert.equal(r.data.games.find((y) => y.id === g.id).status, 'Retired');
  const o = r.data.orders.find((y) => y.issueId === x.id);
  assert.equal(o.kind, 'game');
  const before = r.data.games.length;
  const r2 = ok(await api('receiveOrder', { orderId: o.id }, staff));
  assert.equal(r2.data.games.length, before + 1);
  const added = r2.data.games[r2.data.games.length - 1];
  assert.equal(added.title, g.title); assert.equal(added.status, 'Available');
  assert.equal(r2.data.issues.find((i) => i.id === x.id).resolution, 'Replaced');
});
await t('reports count problems, fixes and cost', async () => {
  const rep = ok(await api('reports', { days: 30 }, owner)).data;
  assert.ok(rep.issues.reported > 0 && rep.issues.resolved > 0 && rep.issues.cost > 0);
  assert.ok(rep.issues.byResolution.Fixed >= 1 && rep.issues.byResolution.Replaced >= 1);
});

console.log('Two devices at once');
await t('20 simultaneous saves from 4 people all land, none lost', async () => {
  const b = await boot();
  const avail = b.games.filter((g) => g.status === 'Available' && !g.issue).slice(0, 20);
  const who = [staff, staff2, lead, owner];
  const res = await Promise.all(avail.map((g, i) => api('checkout', { gameId: g.id, guest: 'G' + i, table: String(i + 1) }, who[i % 4])));
  res.forEach((r) => assert.equal(r.status, 200, r.error));
  const b2 = await boot();
  avail.forEach((g) => assert.ok(b2.open.some((o) => o.gameId === g.id), 'lost checkout of ' + g.id));
  const ids = b2.open.map((o) => o.id); assert.equal(new Set(ids).size, ids.length, 'duplicate checkout IDs');
});
await t('the same game checked out twice at once: one wins, one gets a clear message', async () => {
  const g = (await boot()).games.find((y) => y.status === 'Available' && !y.issue);
  const [a, c] = await Promise.all([api('checkout', { gameId: g.id, guest: 'A', table: '1' }, staff), api('checkout', { gameId: g.id, guest: 'B', table: '2' }, staff2)]);
  assert.equal([a, c].filter((r) => r.status === 200).length, 1);
  assert.match([a, c].find((r) => r.status !== 200).error, /already out/);
});

console.log('Feedback 2: speed');
await t('ping is tiny when nothing changed and carries the data when something did', async () => {
  const p0 = ok(await api('ping', {}, staff));
  const p1 = ok(await timed('ping (no change)', api('ping', {}, staff, p0.v)));
  assert.equal(p1.data, undefined);
  ok(await api('postNote', { note: 'Testing sync' }, lead));
  const p2 = ok(await api('ping', {}, staff, p0.v));
  assert.ok(p2.data && p2.data.notes[0].note === 'Testing sync' && p2.by === 'Maria Gonzalez');
});
for (let i = 0; i < 8; i++) await timed('bootstrap', api('bootstrap', {}, staff));
for (let i = 0; i < 8; i++) {
  const g = (await boot(staff)).games.find((y) => y.status === 'Available' && !y.issue);
  await timed('checkout', api('checkout', { gameId: g.id, guest: 'T', table: '9' }, staff));
}

console.log('Admin and input checks');
await t('formula-looking text is stored as text and exported safely', async () => {
  ok(await api('postNote', { note: '=HYPERLINK("http://x")' }, staff));
  const ex = ok(await api('exportData', {}, owner)).data;
  assert.ok(ex.Notes.some((n) => n.Note.startsWith('=HYPERLINK')));
});
await t('photos must be small images', async () => {
  err(await api('saveStaff', { name: 'Priya Shah', role: 'Staff', active: true, photo: 'javascript:alert(1)' }, owner), /photo/);
  ok(await api('saveStaff', { name: 'Priya Shah', role: 'Staff', active: true, photo: 'data:image/jpeg;base64,AAAA' }, owner));
  assert.equal(ok(await api('staffNames')).data.find((s) => s.name === 'Priya Shah').photo, 'data:image/jpeg;base64,AAAA');
});
await t('the last owner cannot be removed', async () => {
  for (const n of ['Blake Harris', 'Garrett Muehlstein', 'Eka Ogorodnik', 'Jordyn Lo Porto']) ok(await api('saveStaff', { name: n, role: 'Staff', active: true }, owner));
  err(await api('saveStaff', { name: 'Yash Purani', role: 'Staff', active: true }, owner), /at least one active owner/);
});
await t('reset needs RESET typed and keeps staff', async () => {
  err(await api('resetData', { mode: 'blank', confirm: 'yes' }, owner), /RESET/);
  const r = ok(await api('resetData', { mode: 'blank', confirm: 'RESET' }, owner));
  assert.equal(r.data.games.length, 0); assert.equal(r.data.sample, false);
  assert.equal(ok(await api('staffNames')).data.length, 12);
  ok(await api('resetData', { mode: 'sample', confirm: 'reset' }, owner));
});

const med = (a) => { const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.floor(s.length / 2)]); };
console.log('\nTimings on the local storage server (median ms):', Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, med(v)])));
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ', all passed'));
await server.stop();
process.exit(process.exitCode || 0);
