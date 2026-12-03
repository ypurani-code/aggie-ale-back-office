/**
 * Aggie Ale & Games — Back Office: all business rules.
 * Pure functions over one JSON database object, so they run the same in the
 * Netlify function and in the tests. Every action validates its input, changes
 * the database, writes the activity log and returns a short description.
 */
import { createHash, randomBytes } from 'node:crypto';

export const ROLES = { Staff: 1, 'Shift lead': 2, Owner: 3 };
export const TZ = 'America/Chicago';
export const SCHEMA = 2;
const DAY = 86400000;
const SESSION_HOURS = 12;
const MAX_TRIES = 5;
const LOCK_MINUTES = 10;
const LOG_CAP = 4000;

export const DEFAULT_SETTINGS = { OVERDUE_HOURS: 3, ESCROW_TARGET: 22000, ESCROW_TOLERANCE: 500, MAX_QTY: 10000, IDLE_MINUTES: 15 };
export const SETTING_LIMITS = { OVERDUE_HOURS: [0.5, 24], ESCROW_TARGET: [0, 1000000], ESCROW_TOLERANCE: [0, 100000], MAX_QTY: [1, 1000000], IDLE_MINUTES: [1, 240] };
export const CATEGORIES = ['Beer', 'Food', 'Supplies', 'Packages'];
export const OPEN_ORDER = { Ordered: 1, 'Partly received': 1 };
export const OPEN_ISSUE = { Open: 1, Searching: 1, 'Part ordered': 1, 'Part arrived': 1, 'Replacement ordered': 1 };

export class UserError extends Error { constructor(msg, status) { super(msg); this.status = status || 400; } }
const fail = (m, s) => { throw new UserError(m, s); };

/* ---------- small helpers ---------- */

export function clean(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 100);
}
function required(v, label, max) { const s = clean(v, max); if (!s) fail(label + ' is required.'); return s; }
function qtyOf(db, v, label, allowZero) {
  const n = Number(v), max = db.settings.MAX_QTY;
  if (v === '' || v === null || v === undefined || typeof v === 'boolean' || !isFinite(n)) fail(label + ' must be a number.');
  if (n < 0 || (!allowZero && n === 0)) fail(label + (allowZero ? ' cannot be negative.' : ' must be more than zero.'));
  if (n > max) fail(label + ' cannot be more than ' + max + '.');
  return round2(n);
}
function whole(v, label, min, max) {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || !isFinite(n) || Math.floor(n) !== n || n < min || n > max) fail(label + ' must be a whole number from ' + min + ' to ' + max + '.');
  return n;
}
function money(v, label) {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || typeof v === 'boolean' || !isFinite(n) || n < 0 || n > 100000) fail(label + ' must be between $0 and $100,000.');
  return round2(n);
}
function optMoney(v, label) { return (v === '' || v === null || v === undefined) ? null : money(v, label); }
function dateOnly(v, label) {
  if (v === '' || v === null || v === undefined) return '';
  const s = String(v).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s + 'T12:00:00Z'))) fail(label + ' must be a date.');
  return s;
}
export const round2 = (n) => Math.round(n * 100) / 100;
export const iso = (ms) => new Date(ms).toISOString();
export function hashPin(pin, salt) { return createHash('sha256').update(String(salt) + ':' + String(pin)).digest('hex'); }
function hashToken(t) { return createHash('sha256').update('sess:' + t).digest('hex'); }
function nextId(list, prefix, field = 'id') {
  let max = 0;
  list.forEach((r) => { const m = String(r[field] || '').match(/(\d+)$/); if (m) max = Math.max(max, Number(m[1])); });
  return prefix + String(max + 1).padStart(3, '0');
}
function byId(list, id, what) {
  const x = list.find((r) => String(r.id).toUpperCase() === String(id || '').trim().toUpperCase());
  if (!x) fail('No ' + what + ' with ID ' + (id || '(blank)') + '.', 404);
  return x;
}

/** Minutes the bar's time zone is ahead of UTC at a moment (negative in Texas). */
export function tzOffsetMin(ms) {
  const d = new Date(ms);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(d).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return Math.round((asUtc - (ms - (ms % 1000))) / 60000);
}
/** Midnight at the bar on the day of ms. */
export function localMidnight(ms) {
  const off = tzOffsetMin(ms) * 60000;
  const m = Math.floor((ms + off) / DAY) * DAY - off;
  return m + (tzOffsetMin(m) - tzOffsetMin(ms)) * -60000;
}
/** Today's date at the bar as YYYY-MM-DD. */
export function localDate(ms) { return new Date(ms + tzOffsetMin(ms) * 60000).toISOString().slice(0, 10); }

export function log(db, now, staff, action, detail) {
  db.log.push({ t: iso(now), staff, action, detail: clean(detail, 500) });
  if (db.log.length > LOG_CAP) db.log.splice(0, db.log.length - LOG_CAP);
}

/* ---------- sign-in ---------- */

export function staffNames(db, now) {
  const on = onShift(db, now);
  return db.staff.filter((s) => s.active)
    .map((s) => ({ name: s.name, role: s.role, on: on.includes(s.name), photo: s.photo || '' }))
    .sort((a, b) => ROLES[b.role] - ROLES[a.role] || a.name.localeCompare(b.name));
}

export function onShift(db, now) {
  const names = new Set();
  Object.values(db.sessions || {}).forEach((s) => { if (s.exp > now) names.add(s.name); });
  return [...names].sort();
}

function pruneSessions(db, now) {
  Object.keys(db.sessions).forEach((k) => { if (!(db.sessions[k].exp > now)) delete db.sessions[k]; });
}

/** Returns { token, name, role } or throws. Changes db (failed tries, session). */
export function login(db, now, name, pin) {
  name = clean(name, 60); pin = String(pin || '');
  const s = db.staff.find((r) => r.name === name && r.active);
  if (!s) fail('Pick your name from the list.');
  if (s.lockedUntil && s.lockedUntil > now) {
    fail('Too many wrong PINs for ' + name + '. Try again in ' + Math.ceil((s.lockedUntil - now) / 60000) + ' minutes or ask an owner.', 429);
  }
  if (!/^\d{4}$/.test(pin) || hashPin(pin, s.salt) !== s.hash) {
    s.fails = (s.fails || 0) + 1;
    const left = MAX_TRIES - s.fails;
    if (left <= 0) { s.fails = 0; s.lockedUntil = now + LOCK_MINUTES * 60000; log(db, now, name, 'Locked out', 'Too many wrong PINs'); }
    return { error: left > 0 ? 'Wrong PIN. ' + left + (left === 1 ? ' try' : ' tries') + ' left.' : 'Too many wrong PINs. Locked for ' + LOCK_MINUTES + ' minutes.' };
  }
  s.fails = 0; s.lockedUntil = 0;
  pruneSessions(db, now);
  const token = randomBytes(24).toString('base64url');
  db.sessions[hashToken(token)] = { name: s.name, exp: now + SESSION_HOURS * 3600000 };
  log(db, now, s.name, 'Signed in', s.role);
  return { token, name: s.name, role: s.role };
}

export function logout(db, now, token) {
  const k = hashToken(String(token || ''));
  const s = db.sessions[k];
  if (s) { delete db.sessions[k]; log(db, now, s.name, 'Signed out', ''); return true; }
  return false;
}

/** Who is calling. A deactivated or re-roled person is updated on their next tap. */
export function session(db, now, token) {
  if (!token || !/^[\w-]{20,80}$/.test(String(token))) fail('SIGNED_OUT', 401);
  const s = db.sessions[hashToken(token)];
  if (!s || !(s.exp > now)) fail('SIGNED_OUT', 401);
  const row = db.staff.find((r) => r.name === s.name);
  if (!row || !row.active) fail('SIGNED_OUT', 401);
  return { name: row.name, role: row.role, level: ROLES[row.role] || 1 };
}

/* ---------- what every screen sees ---------- */

function issueSummary(i) {
  const parts = (i.pieces || []).map((p) => (p.qty > 1 ? p.qty + ' × ' : '') + p.what).join(', ');
  return (i.kind === 'Damaged' ? 'Damaged: ' : i.kind === 'Both' ? 'Missing/damaged: ' : 'Missing: ') + (parts || i.detail || 'see details');
}

export function itemView(db, i) {
  const open = db.orders.filter((o) => o.kind === 'stock' && o.itemId === i.id && OPEN_ORDER[o.status]);
  const onOrder = round2(open.reduce((s, o) => s + Math.max(0, o.qty - o.received), 0));
  const due = open.map((o) => o.expected).filter(Boolean).sort()[0] || '';
  const low = i.rp !== null && i.rp !== '' && i.onHand <= i.rp;
  return { id: i.id, name: i.name, category: i.category, unit: i.unit, cost: i.cost, onHand: i.onHand, par: i.par,
           reorderPoint: i.rp === '' ? null : i.rp, vendor: i.vendor, active: i.active, low, onOrder, due,
           needsOrder: low && onOrder === 0, suggest: Math.max(0, round2(i.par - i.onHand - onOrder)) };
}

function gameView(db, g) {
  const iss = db.issues.find((x) => x.gameId === g.id && OPEN_ISSUE[x.status]);
  return { id: g.id, title: g.title, minP: g.minP, maxP: g.maxP, minutes: g.minutes, shelf: g.shelf, value: g.value,
           status: g.status, times: g.times, last: g.last || '', notes: g.notes || '',
           issue: iss ? { id: iss.id, status: iss.status, playable: iss.playable, summary: issueSummary(iss) } : null };
}

export function bootstrap(db, now, me) {
  const st = db.settings;
  const open = db.checkouts.filter((c) => c.status === 'Out').map((c) => {
    const mins = Math.max(0, Math.round((now - Date.parse(c.outAt)) / 60000)) || 0;
    return { id: c.id, gameId: c.gameId, title: c.title, guest: c.guest, table: c.table, idHeld: c.idHeld,
             outAt: c.outAt, outBy: c.outBy, minutes: mins, overdue: mins > st.OVERDUE_HOURS * 60 };
  }).sort((a, b) => b.minutes - a.minutes);
  const recentCut = now - 14 * DAY;
  const weekCut = now - 8 * DAY;
  // Only recent checkouts go to the device; the week chart is bucketed in the bar's time zone on the device.
  const outs = [];
  for (let k = db.checkouts.length - 1; k >= 0; k--) {
    const c = db.checkouts[k];
    if (Date.parse(c.outAt) < weekCut) break;
    if (c.status !== 'Voided') outs.push(c.outAt);
  }
  return {
    me, settings: st, sample: !!db.sample,
    games: db.games.map((g) => gameView(db, g)),
    items: db.items.filter((i) => i.active).map((i) => itemView(db, i)),
    open,
    orders: db.orders.filter((o) => OPEN_ORDER[o.status] || Date.parse(o.closedAt || o.orderedAt) >= weekCut).map(orderView),
    issues: db.issues.filter((x) => OPEN_ISSUE[x.status] || Date.parse(x.resolvedAt || x.reportedAt) >= recentCut).map((x) => issueView(db, x)),
    activity: db.log.filter((l) => l.action !== 'Signed in' && l.action !== 'Signed out').slice(-40).reverse(),
    notes: db.notes.slice(-12).reverse(),
    outs, onShift: onShift(db, now), vendors: vendors(db)
  };
}

function vendors(db) { return [...new Set(db.items.map((i) => i.vendor).concat(db.orders.map((o) => o.vendor)).filter(Boolean))].sort(); }
function orderView(o) { return Object.assign({}, o, { remaining: Math.max(0, round2(o.qty - o.received)) }); }
function issueView(db, x) {
  const co = x.checkoutId ? db.checkouts.find((c) => c.id === x.checkoutId) : null;
  return Object.assign({}, x, { summary: issueSummary(x), outBy: co ? co.outBy : '', outAt: co ? co.outAt : '' });
}

/* ---------- game checkout ---------- */

export function checkout(db, now, me, a) {
  const g = byId(db.games, a.gameId, 'game');
  const guest = required(a.guest, 'Guest first name', 40);
  const table = required(a.table, 'Table', 10);
  const already = db.checkouts.find((c) => c.status === 'Out' && c.gameId === g.id);
  if (already) fail(g.title + ' (' + g.id + ') is already out at table ' + already.table + ', checked out by ' + already.outBy + '.', 409);
  if (g.status === 'Repair') fail(g.title + ' is set aside: ' + (gameView(db, g).issue ? gameView(db, g).issue.summary : g.notes || 'needs repair') + '.', 409);
  if (g.status === 'Retired') fail(g.title + ' is retired from the library.', 409);
  const id = nextId(db.checkouts, 'C-');
  db.checkouts.push({ id, gameId: g.id, title: g.title, guest, table, idHeld: !!a.idHeld, outAt: iso(now), outBy: me.name,
                      backAt: '', backBy: '', complete: '', note: '', status: 'Out', voidReason: '', issueId: '' });
  g.status = 'Out'; g.times = (g.times || 0) + 1; g.last = iso(now);
  log(db, now, me.name, 'Checked out', g.id + ' ' + g.title + ' to ' + guest + ', table ' + table);
  return 'checked out ' + g.title;
}

function openCheckout(db, id) {
  const c = db.checkouts.find((r) => r.id === String(id || ''));
  if (!c) fail('That checkout was not found.', 404);
  if (c.status !== 'Out') fail(c.title + ' is not checked out. It was already ' + c.status.toLowerCase() + (c.backBy ? ' by ' + c.backBy : '') + '.', 409);
  return c;
}

/** Cleans a missing/damaged report from a form. */
function readReport(a) {
  const kinds = ['Missing', 'Damaged', 'Both'];
  const kind = kinds.includes(a.kind) ? a.kind : 'Missing';
  const pieces = (Array.isArray(a.pieces) ? a.pieces : []).slice(0, 12).map((p) => ({
    what: clean(p && p.what, 80), qty: p && p.qty !== '' && p.qty != null ? whole(p.qty, 'Number of pieces', 1, 999) : 1
  })).filter((p) => p.what);
  const detail = clean(a.detail || a.note, 300);
  if (!pieces.length && !detail) fail('Say what is missing or damaged.');
  if (a.playable !== true && a.playable !== false) fail('Say whether the game can still be played.');
  return { kind, pieces, detail, playable: a.playable };
}

export function checkin(db, now, me, a) {
  const c = openCheckout(db, a.checkoutId);
  if (a.piecesComplete !== true && a.piecesComplete !== false) fail('Say whether all pieces are back.');
  const g = byId(db.games, c.gameId, 'game');
  Object.assign(c, { backAt: iso(now), backBy: me.name, complete: a.piecesComplete ? 'Yes' : 'No', status: 'Returned' });
  if (a.piecesComplete) {
    g.status = 'Available';
    log(db, now, me.name, 'Checked in', c.gameId + ' ' + c.title);
    return 'checked in ' + c.title;
  }
  const r = readReport(a);
  const iss = openIssue(db, now, me, g, r, c);
  c.note = issueSummary(iss); c.issueId = iss.id;
  log(db, now, me.name, 'Checked in', c.gameId + ' ' + c.title + ' (' + c.note + (r.playable ? ', still playable' : ', set aside') + ')');
  return 'checked in ' + c.title + ' with a problem';
}

/** Opens an issue, or adds to the game's open one. Sets the game's status. */
function openIssue(db, now, me, g, r, co) {
  let iss = db.issues.find((x) => x.gameId === g.id && OPEN_ISSUE[x.status]);
  if (iss) {
    iss.pieces = iss.pieces.concat(r.pieces);
    if (r.detail) iss.detail = clean((iss.detail ? iss.detail + ' / ' : '') + r.detail, 600);
    if (r.kind !== iss.kind) iss.kind = 'Both';
    iss.playable = iss.playable && r.playable;
    iss.history.push({ t: iso(now), staff: me.name, action: 'Added to report', note: issueSummary(Object.assign({}, r)) + (co ? ' (table ' + co.table + ')' : '') });
  } else {
    iss = { id: nextId(db.issues, 'P-'), gameId: g.id, title: g.title, checkoutId: co ? co.id : '', guest: co ? co.guest : '', table: co ? co.table : '',
            reportedAt: iso(now), reportedBy: me.name, kind: r.kind, pieces: r.pieces, detail: r.detail, playable: r.playable,
            status: 'Open', resolution: '', resolvedAt: '', resolvedBy: '', cost: 0, orderId: '',
            history: [{ t: iso(now), staff: me.name, action: 'Reported', note: (co ? 'At check-in from table ' + co.table + ' (' + co.guest + ')' : 'Found on the shelf') + (r.playable ? '; still playable' : '; set aside') }] };
    db.issues.push(iss);
  }
  g.status = iss.playable ? 'Available' : 'Repair';
  g.notes = issueSummary(iss);
  return iss;
}

export function reportIssue(db, now, me, a) {
  const g = byId(db.games, a.gameId, 'game');
  if (g.status === 'Out') fail('Check this game in first, and report the problem there.', 409);
  if (g.status === 'Retired') fail(g.title + ' is retired.', 409);
  const iss = openIssue(db, now, me, g, readReport(a), null);
  log(db, now, me.name, 'Reported a problem', g.id + ' ' + g.title + ': ' + issueSummary(iss));
  return 'reported a problem with ' + g.title;
}

export function voidCheckout(db, now, me, a) {
  const c = openCheckout(db, a.checkoutId);
  const reason = required(a.reason, 'A reason', 200);
  Object.assign(c, { status: 'Voided', voidReason: reason, backAt: iso(now), backBy: me.name });
  const g = byId(db.games, c.gameId, 'game');
  const iss = db.issues.find((x) => x.gameId === g.id && OPEN_ISSUE[x.status]);
  g.status = iss && !iss.playable ? 'Repair' : 'Available';
  g.times = Math.max(0, (g.times || 0) - 1);
  log(db, now, me.name, 'Voided checkout', c.id + ' ' + c.title + ': ' + reason);
  return 'undid a checkout';
}

/* ---------- missing pieces: the fix-it workflow ---------- */

function closeIssue(db, now, me, iss, resolution, note, cost) {
  Object.assign(iss, { status: 'Resolved', resolution, resolvedAt: iso(now), resolvedBy: me.name, cost: round2((iss.cost || 0) + (cost || 0)) });
  iss.history.push({ t: iso(now), staff: me.name, action: resolution, note: note || '' });
  const g = db.games.find((x) => x.id === iss.gameId);
  if (g && g.status !== 'Retired' && g.status !== 'Out') g.status = 'Available';
  if (g && g.status !== 'Retired') g.notes = resolution === 'Substitute piece' ? clean('Uses a substitute: ' + note, 300) : '';
}

const ISSUE_ACTIONS = { note: 1, searching: 1, found: 1, playable: 2, substitute: 2, orderPart: 2, fixed: 2, retire: 2 };

export function issueAction(db, now, me, a) {
  const iss = byId(db.issues, a.issueId, 'problem report');
  const act = String(a.action || '');
  if (!ISSUE_ACTIONS[act]) fail('Unknown action.');
  if (me.level < ISSUE_ACTIONS[act]) fail('Your role (' + me.role + ') cannot do that. Ask a shift lead.', 403);
  if (!OPEN_ISSUE[iss.status]) fail('This problem was already closed (' + iss.resolution + ').', 409);
  const g = byId(db.games, iss.gameId, 'game');
  const note = clean(a.note, 300);
  const H = (action, n) => iss.history.push({ t: iso(now), staff: me.name, action, note: n || '' });
  let what;
  if (act === 'note') { if (!note) fail('Write the update.'); H('Update', note); what = 'updated a problem report'; }
  else if (act === 'searching') { iss.status = 'Searching'; H('Searching', note || 'Checking under tables and lost and found'); what = 'is searching for pieces'; }
  else if (act === 'found') {
    if (g.status === 'Out') fail('The game is out at a table. Check it in first.', 409);
    closeIssue(db, now, me, iss, 'Found', note || 'Pieces found and put back'); what = 'found the missing pieces';
  } else if (act === 'playable') {
    iss.playable = !!a.playable;
    if (g.status !== 'Out') g.status = iss.playable ? 'Available' : 'Repair';
    H(iss.playable ? 'Marked playable' : 'Set aside', note); what = iss.playable ? 'put a game back in play' : 'set a game aside';
  } else if (act === 'substitute') {
    if (!note) fail('Say what was used in place of the missing pieces.');
    if (g.status === 'Out') fail('The game is out at a table. Check it in first.', 409);
    closeIssue(db, now, me, iss, 'Substitute piece', note, optMoney(a.cost, 'Cost') || 0); what = 'fixed a game with a substitute';
  } else if (act === 'fixed') {
    if (g.status === 'Out') fail('The game is out at a table. Check it in first.', 409);
    closeIssue(db, now, me, iss, 'Fixed', note || 'Repaired', optMoney(a.cost, 'Cost') || 0); what = 'fixed ' + g.title;
  } else if (act === 'orderPart') {
    const desc = required(a.what, 'What to order', 120);
    const vendor = required(a.vendor, 'Who to order from', 60);
    const o = newOrder(db, now, me, { kind: 'part', vendor, item: g.title + ': ' + desc, unit: 'set', qty: 1, unitCost: optMoney(a.cost, 'Cost') || 0,
                                      expected: dateOnly(a.expected, 'Expected date'), note, issueId: iss.id });
    iss.status = 'Part ordered'; iss.orderId = o.id; H('Part ordered', desc + ' from ' + vendor + ' (' + o.id + ')' + (o.expected ? ', due ' + o.expected : ''));
    what = 'ordered a replacement part';
  } else if (act === 'retire') {
    if (g.status === 'Out') fail('The game is out at a table. Check it in first.', 409);
    g.status = 'Retired'; g.notes = clean('Retired: ' + (note || issueSummary(iss)), 300);
    if (a.reorder) {
      const vendor = required(a.vendor, 'Who to order the new copy from', 60);
      const o = newOrder(db, now, me, { kind: 'game', vendor, item: g.title + ' (new copy)', unit: 'game', qty: 1,
        unitCost: optMoney(a.cost, 'Cost') ?? g.value, expected: dateOnly(a.expected, 'Expected date'), note, issueId: iss.id,
        game: { title: g.title, minP: g.minP, maxP: g.maxP, minutes: g.minutes, shelf: g.shelf, value: g.value, replaces: g.id } });
      iss.status = 'Replacement ordered'; iss.orderId = o.id;
      H('Retired and reordered', 'New copy from ' + vendor + ' (' + o.id + ')' + (note ? '. ' + note : ''));
      what = 'retired ' + g.title + ' and ordered a new copy';
    } else {
      closeIssue(db, now, me, iss, 'Retired', note, 0);
      g.status = 'Retired'; g.notes = clean('Retired: ' + (note || issueSummary(iss)), 300);
      what = 'retired ' + g.title;
    }
  }
  if (iss.status !== 'Resolved' && g.status !== 'Retired' && g.status !== 'Out') g.notes = issueSummary(iss);
  log(db, now, me.name, 'Problem ' + iss.id, g.id + ' ' + g.title + ': ' + what + (note ? ' (' + note + ')' : ''));
  return what;
}

/** For a game in Repair from before issues existed. */
export function clearRepair(db, now, me, a) {
  const g = byId(db.games, a.gameId, 'game');
  if (g.status !== 'Repair') fail(g.title + ' is not set aside for repair.', 409);
  const iss = db.issues.find((x) => x.gameId === g.id && OPEN_ISSUE[x.status]);
  if (iss) return issueAction(db, now, me, { issueId: iss.id, action: a.retire ? 'retire' : 'fixed', note: a.note });
  const note = clean(a.note, 300);
  g.status = a.retire ? 'Retired' : 'Available'; g.notes = note;
  log(db, now, me.name, a.retire ? 'Retired game' : 'Cleared repair', g.id + ' ' + g.title + (note ? ': ' + note : ''));
  return a.retire ? 'retired ' + g.title : 'cleared ' + g.title;
}

/* ---------- inventory ---------- */

function findItem(db, id) {
  const i = db.items.find((r) => r.id === String(id || '') && r.active);
  if (!i) fail('That item was not found.', 404);
  return i;
}

function move(db, now, me, i, type, change, note, orderId) {
  i.onHand = round2(i.onHand + change);
  db.movements.push({ t: iso(now), staff: me.name, itemId: i.id, item: i.name, type, qty: change, after: i.onHand, cost: i.cost,
                      value: round2(change * i.cost), note: note || '', orderId: orderId || '' });
  return i.onHand;
}

/** Stock that arrives with no order on file (lead or owner only). */
export function receive(db, now, me, a) {
  const i = findItem(db, a.itemId);
  const q = qtyOf(db, a.qty, 'Quantity received', false);
  const c = optMoney(a.unitCost, 'Unit cost'); if (c !== null) i.cost = c;
  const after = move(db, now, me, i, 'Receive', q, clean(a.note, 200) || 'No order on file');
  log(db, now, me.name, 'Received', i.name + ': +' + q + ' ' + i.unit + ' with no order on file (now ' + after + ')');
  return 'received ' + i.name;
}

export function logWaste(db, now, me, a) {
  const i = findItem(db, a.itemId);
  const q = qtyOf(db, a.qty, 'Quantity wasted', false);
  const reason = required(a.reason, 'A reason', 200);
  if (q > i.onHand) fail('Only ' + i.onHand + ' ' + i.unit + ' of ' + i.name + ' on hand.');
  move(db, now, me, i, 'Waste', -q, reason);
  log(db, now, me.name, 'Logged waste', i.name + ': -' + q + ' ' + i.unit + ' (' + reason + ')');
  return 'logged waste';
}

export function submitCount(db, now, me, a) {
  const list = Array.isArray(a.counts) ? a.counts : [];
  if (!list.length) fail('Enter at least one counted quantity.');
  if (list.length > 500) fail('Too many lines in one count.');
  const checked = list.map((c) => ({ i: findItem(db, c && c.itemId), q: qtyOf(db, c && c.counted, 'Counted quantity', true) }));
  let changed = 0;
  checked.forEach((c) => { const d = round2(c.q - c.i.onHand); if (d !== 0) { move(db, now, me, c.i, 'Count', d, 'Count variance'); changed++; } });
  log(db, now, me.name, 'Submitted count', checked.length + ' items counted, ' + changed + ' adjusted');
  return 'submitted a count';
}

/* ---------- orders: the loop between whoever orders and whoever receives ---------- */

function newOrder(db, now, me, o) {
  const row = Object.assign({ id: nextId(db.orders, 'O-'), po: o.po || '', kind: 'stock', itemId: '', item: '', unit: '', vendor: '', qty: 0, unitCost: 0,
    expected: '', orderedAt: iso(now), orderedBy: me.name, note: '', status: 'Ordered', received: 0, receipts: [], closedAt: '', closeNote: '', issueId: '', game: null }, o);
  db.orders.push(row);
  return row;
}

export function placeOrder(db, now, me, a) {
  const lines = Array.isArray(a.lines) ? a.lines.slice(0, 60) : [];
  if (!lines.length) fail('Pick at least one item to order.');
  const expected = dateOnly(a.expected, 'Expected delivery date');
  const note = clean(a.note, 200);
  const checked = lines.map((l) => {
    const i = findItem(db, l && l.itemId);
    const q = qtyOf(db, l && l.qty, 'Quantity for ' + i.name, false);
    const v = itemView(db, i);
    if (v.onOrder > 0 && !a.extra) fail(i.name + ' is already on order (' + v.onOrder + ' ' + i.unit + (v.due ? ', due ' + v.due : '') + '). Receive or cancel that order first, or tick "order extra".', 409);
    const c = optMoney(l.unitCost, 'Unit cost');
    return { i, q, c: c === null ? i.cost : c };
  });
  const po = 'PO-' + String(db.orders.reduce((m, o) => Math.max(m, Number(String(o.po).replace(/\D/g, '')) || 0), 0) + 1).padStart(4, '0');
  checked.forEach((x) => newOrder(db, now, me, { po, kind: 'stock', itemId: x.i.id, item: x.i.name, unit: x.i.unit, vendor: clean(a.vendor, 60) || x.i.vendor,
                                                 qty: x.q, unitCost: x.c, expected, note }));
  const total = round2(checked.reduce((s, x) => s + x.q * x.c, 0));
  log(db, now, me.name, 'Placed order', po + ': ' + checked.map((x) => x.q + ' ' + x.i.unit + ' ' + x.i.name).join(', ') + ' ($' + total + (expected ? ', due ' + expected : '') + ')');
  return 'ordered ' + (checked.length === 1 ? checked[0].i.name : checked.length + ' items');
}

/** Anyone on shift can receive a delivery that was ordered. Short deliveries stay open unless closed. */
export function receiveOrder(db, now, me, a) {
  const o = byId(db.orders, a.orderId, 'order');
  if (!OPEN_ORDER[o.status]) fail('Order ' + o.id + ' is already ' + o.status.toLowerCase() + '.', 409);
  const note = clean(a.note, 200);
  if (o.kind === 'stock') {
    const i = findItem(db, o.itemId);
    const q = qtyOf(db, a.qty, 'Quantity received', false);
    const c = optMoney(a.unitCost, 'Unit cost'); if (c !== null) { i.cost = c; o.unitCost = c; }
    move(db, now, me, i, 'Receive', q, (o.po || o.id) + (note ? ': ' + note : ''), o.id);
    o.received = round2(o.received + q);
    o.receipts.push({ t: iso(now), staff: me.name, qty: q, note });
    const short = round2(o.qty - o.received);
    if (short <= 0) { o.status = 'Received'; o.closedAt = iso(now); if (short < 0) o.closeNote = 'Over by ' + (-short) + ' ' + o.unit; }
    else if (a.closeShort) { o.status = 'Received'; o.closedAt = iso(now); o.closeNote = 'Closed short by ' + short + ' ' + o.unit + (note ? ': ' + note : ''); }
    else o.status = 'Partly received';
    log(db, now, me.name, 'Received order', o.id + ' ' + i.name + ': +' + q + ' of ' + o.qty + ' ' + o.unit + (o.status === 'Partly received' ? ' (' + short + ' still to come)' : o.closeNote ? ' (' + o.closeNote + ')' : ''));
    return 'received ' + i.name;
  }
  o.received = o.qty; o.status = 'Received'; o.closedAt = iso(now);
  o.receipts.push({ t: iso(now), staff: me.name, qty: o.qty, note });
  const iss = o.issueId ? db.issues.find((x) => x.id === o.issueId) : null;
  if (o.kind === 'part' && iss && OPEN_ISSUE[iss.status]) {
    iss.status = 'Part arrived';
    iss.history.push({ t: iso(now), staff: me.name, action: 'Part arrived', note: note || o.item });
  }
  if (o.kind === 'game' && o.game) {
    const id = nextId(db.games, 'G-');
    db.games.push({ id, title: o.game.title, minP: o.game.minP, maxP: o.game.maxP, minutes: o.game.minutes, shelf: o.game.shelf,
                    value: o.unitCost || o.game.value, status: 'Available', times: 0, last: '', notes: o.game.replaces ? 'Replaces ' + o.game.replaces : '' });
    if (iss && OPEN_ISSUE[iss.status]) {
      Object.assign(iss, { status: 'Resolved', resolution: 'Replaced', resolvedAt: iso(now), resolvedBy: me.name, cost: round2((iss.cost || 0) + (o.unitCost || 0)) });
      iss.history.push({ t: iso(now), staff: me.name, action: 'Replaced', note: 'New copy ' + id + ' on the shelf' });
    }
    log(db, now, me.name, 'Received order', o.id + ' ' + o.item + ': new copy ' + id + ' added to the library');
    return 'received a new copy of ' + o.game.title;
  }
  log(db, now, me.name, 'Received order', o.id + ' ' + o.item + (note ? ' (' + note + ')' : ''));
  return 'received ' + o.item;
}

export function updateOrder(db, now, me, a) {
  const o = byId(db.orders, a.orderId, 'order');
  if (!OPEN_ORDER[o.status]) fail('Order ' + o.id + ' is already ' + o.status.toLowerCase() + '.', 409);
  const note = clean(a.note, 200);
  if (a.cancel) {
    if (!note) fail('Say why the order is cancelled.');
    o.status = 'Cancelled'; o.closedAt = iso(now); o.closeNote = note;
    const iss = o.issueId ? db.issues.find((x) => x.id === o.issueId) : null;
    if (iss && OPEN_ISSUE[iss.status]) { iss.status = 'Open'; iss.orderId = ''; iss.history.push({ t: iso(now), staff: me.name, action: 'Order cancelled', note }); }
    log(db, now, me.name, 'Cancelled order', o.id + ' ' + o.item + ': ' + note);
    return 'cancelled an order';
  }
  const exp = dateOnly(a.expected, 'Expected date');
  if (!exp && !note) fail('Change the date or add a note.');
  if (exp) o.expected = exp;
  if (note) o.note = clean((o.note ? o.note + ' / ' : '') + note, 300);
  log(db, now, me.name, 'Updated order', o.id + ' ' + o.item + (exp ? ': now due ' + exp : '') + (note ? ' (' + note + ')' : ''));
  return 'updated an order';
}

export function postNote(db, now, me, a) {
  const text = required(a.note, 'A note', 300);
  db.notes.push({ t: iso(now), staff: me.name, note: text });
  if (db.notes.length > 500) db.notes.splice(0, db.notes.length - 500);
  log(db, now, me.name, 'Posted a shift note', text);
  return 'posted a note';
}

/* ---------- reports (owners) ---------- */

export function reports(db, now, me, args) {
  const st = db.settings;
  const days = [7, 30, 90, 365].includes(Number(args.days)) ? Number(args.days) : 0;
  const since = days ? now - days * DAY : 0;
  const inRange = (t) => Date.parse(t) >= since;
  const items = db.items.filter((i) => i.active).map((i) => itemView(db, i));
  const byCat = { Beer: 0, Food: 0, Supplies: 0, Packages: 0 };
  items.forEach((i) => { byCat[i.category] = (byCat[i.category] || 0) + i.onHand * i.cost; });
  byCat['Game library'] = db.games.filter((g) => g.status !== 'Retired').reduce((s, g) => s + g.value, 0);
  const total = Object.values(byCat).reduce((s, v) => s + v, 0);
  const diff = total - st.ESCROW_TARGET;

  const reorder = {};
  items.filter((i) => i.needsOrder).forEach((i) => {
    const v = i.vendor || 'No vendor set';
    (reorder[v] = reorder[v] || []).push({ id: i.id, name: i.name, unit: i.unit, onHand: i.onHand, reorderPoint: i.reorderPoint, suggest: i.suggest, cost: i.cost });
  });

  const counts = {}, staffCo = {}, minutes = [];
  db.checkouts.forEach((c) => {
    if (c.status === 'Voided' || !inRange(c.outAt)) return;
    counts[c.gameId] = (counts[c.gameId] || 0) + 1;
    staffCo[c.outBy] = (staffCo[c.outBy] || 0) + 1;
    if (c.status === 'Returned' && c.backAt) minutes.push((Date.parse(c.backAt) - Date.parse(c.outAt)) / 60000);
  });
  const popularity = db.games.filter((g) => g.status !== 'Retired').map((g) => ({ id: g.id, title: g.title, n: counts[g.id] || 0, status: g.status }))
    .sort((a, b) => b.n - a.n || a.title.localeCompare(b.title));

  const wasteItem = {}, wasteStaff = {};
  let wasteTotal = 0, received = 0;
  db.movements.forEach((m) => {
    if (!inRange(m.t)) return;
    if (m.type === 'Receive') received += m.value;
    if (m.type !== 'Waste') return;
    const v = Math.abs(m.value);
    wasteItem[m.item] = wasteItem[m.item] || { qty: 0, value: 0 };
    wasteItem[m.item].qty += Math.abs(m.qty); wasteItem[m.item].value += v;
    wasteStaff[m.staff] = (wasteStaff[m.staff] || 0) + v; wasteTotal += v;
  });

  const today = localDate(now);
  const openOrders = db.orders.filter((o) => OPEN_ORDER[o.status]);
  const late = openOrders.filter((o) => o.expected && o.expected < today).map(orderView);
  const shorts = db.orders.filter((o) => o.kind === 'stock' && inRange(o.orderedAt) && (o.status === 'Partly received' || /short/i.test(o.closeNote)))
    .map((o) => ({ id: o.id, item: o.item, vendor: o.vendor, qty: o.qty, received: o.received, unit: o.unit, status: o.status, note: o.closeNote }));
  const placed = db.orders.filter((o) => inRange(o.orderedAt) && o.status !== 'Cancelled');
  const byVendor = {};
  placed.forEach((o) => { const v = byVendor[o.vendor] = byVendor[o.vendor] || { vendor: o.vendor, orders: 0, value: 0, late: 0, short: 0 }; v.orders++; v.value += o.qty * o.unitCost; });
  late.forEach((o) => { if (byVendor[o.vendor]) byVendor[o.vendor].late++; });
  shorts.forEach((o) => { if (byVendor[o.vendor]) byVendor[o.vendor].short++; });

  const issues = db.issues.filter((x) => inRange(x.reportedAt));
  const resolved = db.issues.filter((x) => x.status === 'Resolved' && inRange(x.resolvedAt));
  const days2fix = resolved.map((x) => (Date.parse(x.resolvedAt) - Date.parse(x.reportedAt)) / DAY);
  const byGame = {};
  issues.forEach((x) => { const k = x.title; byGame[k] = byGame[k] || { title: k, n: 0 }; byGame[k].n++; });
  const byResolution = {};
  resolved.forEach((x) => { byResolution[x.resolution] = (byResolution[x.resolution] || 0) + 1; });
  const retiredValue = resolved.filter((x) => x.resolution === 'Retired').reduce((s, x) => { const g = db.games.find((y) => y.id === x.gameId); return s + (g ? g.value : 0); }, 0);

  return {
    days,
    value: { byCategory: byCat, total, target: st.ESCROW_TARGET, tolerance: st.ESCROW_TOLERANCE, diff, pass: Math.abs(diff) <= st.ESCROW_TOLERANCE },
    reorder, popularity,
    checkouts: { total: Object.values(counts).reduce((s, n) => s + n, 0), avgMinutes: minutes.length ? Math.round(minutes.reduce((s, m) => s + m, 0) / minutes.length) : 0,
                 byStaff: Object.keys(staffCo).map((k) => ({ name: k, n: staffCo[k] })).sort((a, b) => b.n - a.n) },
    received,
    waste: { total: wasteTotal,
             byItem: Object.keys(wasteItem).map((k) => ({ name: k, qty: wasteItem[k].qty, value: wasteItem[k].value })).sort((a, b) => b.value - a.value),
             byStaff: Object.keys(wasteStaff).map((k) => ({ name: k, value: wasteStaff[k] })).sort((a, b) => b.value - a.value) },
    orders: { open: openOrders.length, openValue: round2(openOrders.reduce((s, o) => s + Math.max(0, o.qty - o.received) * o.unitCost, 0)),
              late, shorts, byVendor: Object.values(byVendor).sort((a, b) => b.value - a.value) },
    issues: { reported: issues.length, open: db.issues.filter((x) => OPEN_ISSUE[x.status]).length, resolved: resolved.length,
              avgDays: days2fix.length ? Math.round(days2fix.reduce((s, d) => s + d, 0) / days2fix.length * 10) / 10 : 0,
              cost: round2(resolved.reduce((s, x) => s + (x.cost || 0), 0) + retiredValue),
              byGame: Object.values(byGame).sort((a, b) => b.n - a.n).slice(0, 8), byResolution }
  };
}

/* ---------- admin (owners) ---------- */

export function adminData(db, now) {
  return { staff: db.staff.map((s) => ({ name: s.name, role: s.role, active: s.active, photo: s.photo || '' })),
           items: db.items.map((i) => itemView(db, i)), log: db.log.slice(-300).reverse(), settings: db.settings, onShift: onShift(db, now) };
}

export function saveItem(db, now, me, a) {
  if (!CATEGORIES.includes(a.category)) fail('Pick a category.');
  const rp = (a.reorderPoint === '' || a.reorderPoint == null) ? null : qtyOf(db, a.reorderPoint, 'Reorder point', true);
  const f = { name: required(a.name, 'Item name', 80), category: a.category, unit: required(a.unit, 'Unit', 20), cost: money(a.cost, 'Unit cost'),
              par: qtyOf(db, a.par, 'Par level', true), rp, vendor: clean(a.vendor, 60), active: a.active !== false };
  const dup = db.items.find((r) => r.name.toLowerCase() === f.name.toLowerCase() && r.id !== String(a.id || ''));
  if (dup) fail('An item named ' + f.name + ' already exists (' + dup.id + ').', 409);
  if (a.id) {
    const i = db.items.find((r) => r.id === String(a.id));
    if (!i) fail('That item was not found.', 404);
    Object.assign(i, f);
    log(db, now, me.name, 'Edited item', i.id + ' ' + f.name);
  } else {
    f.id = nextId(db.items, 'I-'); f.onHand = 0;
    db.items.push(f);
    log(db, now, me.name, 'Added item', f.id + ' ' + f.name);
  }
  return 'saved item ' + f.name;
}

export function saveGame(db, now, me, a) {
  const minP = whole(a.minP, 'Minimum players', 1, 30), maxP = whole(a.maxP, 'Maximum players', 1, 30);
  if (maxP < minP) fail('Maximum players must be at least the minimum.');
  const f = { title: required(a.title, 'Title', 80), minP, maxP, minutes: whole(a.minutes, 'Play time', 1, 600), shelf: clean(a.shelf, 20), value: money(a.value, 'Replacement value') };
  if (a.id) {
    const g = byId(db.games, a.id, 'game');
    Object.assign(g, f);
    log(db, now, me.name, 'Edited game', g.id + ' ' + f.title);
  } else {
    f.id = nextId(db.games, 'G-'); Object.assign(f, { status: 'Available', times: 0, last: '', notes: '' });
    db.games.push(f);
    log(db, now, me.name, 'Added game', f.id + ' ' + f.title);
  }
  return 'saved game ' + f.title;
}

export function saveStaff(db, now, me, a) {
  const name = required(a.name, 'Name', 40);
  if (!ROLES[a.role]) fail('Pick a role.');
  const pin = String(a.pin || '');
  if (pin && !/^\d{4}$/.test(pin)) fail('The PIN must be exactly 4 digits.');
  const active = a.active !== false;
  let photo;
  if (a.photo === '') photo = '';
  else if (a.photo !== undefined && a.photo !== null) {
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(a.photo)) || String(a.photo).length > 90000) fail('The photo must be a small JPEG or PNG.');
    photo = String(a.photo);
  }
  const s = db.staff.find((r) => r.name.toLowerCase() === name.toLowerCase());
  if (s) {
    const owners = db.staff.filter((r) => r.role === 'Owner' && r.active);
    if (s.role === 'Owner' && s.active && owners.length === 1 && (a.role !== 'Owner' || !active)) fail('There must always be at least one active owner.');
    s.role = a.role; s.active = active;
    if (photo !== undefined) s.photo = photo;
    if (pin) { s.salt = randomBytes(12).toString('hex'); s.hash = hashPin(pin, s.salt); s.fails = 0; s.lockedUntil = 0; }
    if (!active) Object.keys(db.sessions).forEach((k) => { if (db.sessions[k].name === s.name) delete db.sessions[k]; });
    log(db, now, me.name, 'Edited staff', s.name + ': ' + a.role + (active ? '' : ', deactivated') + (pin ? ', PIN reset' : '') + (photo !== undefined ? (photo ? ', new photo' : ', photo removed') : ''));
  } else {
    if (!pin) fail('A new staff member needs a 4-digit PIN.');
    const salt = randomBytes(12).toString('hex');
    db.staff.push({ name, role: a.role, salt, hash: hashPin(pin, salt), active, fails: 0, lockedUntil: 0, photo: photo || '' });
    log(db, now, me.name, 'Added staff', name + ' as ' + a.role);
  }
  return 'updated staff';
}

export function saveSetting(db, now, me, a) {
  const lim = SETTING_LIMITS[a.key];
  if (!lim) fail('Unknown setting.');
  const n = Number(a.value);
  if (a.value === '' || !isFinite(n) || n < lim[0] || n > lim[1]) fail('Enter a number from ' + lim[0] + ' to ' + lim[1] + '.');
  db.settings[a.key] = n;
  log(db, now, me.name, 'Changed setting', a.key + ' = ' + n);
  return 'changed a setting';
}

/** Everything as plain tables, for "Download as spreadsheet". */
export function exportData(db) {
  return {
    Items: db.items.map((i) => ({ ItemID: i.id, Name: i.name, Category: i.category, Unit: i.unit, 'Unit cost': i.cost, 'On hand': i.onHand, 'Par level': i.par, 'Reorder point': i.rp ?? '', Vendor: i.vendor, Active: i.active ? 'Yes' : 'No' })),
    Games: db.games.map((g) => ({ GameID: g.id, Title: g.title, 'Min players': g.minP, 'Max players': g.maxP, Minutes: g.minutes, Shelf: g.shelf, 'Replacement value': g.value, Status: g.status, 'Times checked out': g.times, 'Last checked out': g.last, Notes: g.notes })),
    Checkouts: db.checkouts.map((c) => ({ CheckoutID: c.id, GameID: c.gameId, Title: c.title, Guest: c.guest, Table: c.table, 'ID held': c.idHeld ? 'Yes' : 'No', 'Out at': c.outAt, 'Out by': c.outBy, 'Returned at': c.backAt, 'Returned by': c.backBy, 'Pieces complete': c.complete, 'Problem': c.note, Status: c.status, 'Void reason': c.voidReason })),
    Orders: db.orders.map((o) => ({ OrderID: o.id, PO: o.po, Type: o.kind, Item: o.item, Vendor: o.vendor, Qty: o.qty, Unit: o.unit, 'Unit cost': o.unitCost, 'Ordered at': o.orderedAt, 'Ordered by': o.orderedBy, Expected: o.expected, Status: o.status, Received: o.received, 'Closed at': o.closedAt, 'Close note': o.closeNote, Note: o.note, 'Problem report': o.issueId })),
    Problems: db.issues.map((x) => ({ ProblemID: x.id, GameID: x.gameId, Title: x.title, Reported: x.reportedAt, 'Reported by': x.reportedBy, Table: x.table, Guest: x.guest, Kind: x.kind, Pieces: x.pieces.map((p) => p.qty + ' x ' + p.what).join('; '), Detail: x.detail, Playable: x.playable ? 'Yes' : 'No', Status: x.status, Resolution: x.resolution, 'Resolved at': x.resolvedAt, 'Resolved by': x.resolvedBy, Cost: x.cost, History: x.history.map((h) => h.t.slice(0, 16) + ' ' + h.staff + ': ' + h.action + (h.note ? ' (' + h.note + ')' : '')).join(' | ') })),
    Movements: db.movements.map((m) => ({ Time: m.t, Staff: m.staff, ItemID: m.itemId, Item: m.item, Type: m.type, 'Qty change': m.qty, 'On hand after': m.after, 'Unit cost': m.cost, 'Value change': m.value, Note: m.note, Order: m.orderId })),
    Notes: db.notes.map((n) => ({ Time: n.t, Staff: n.staff, Note: n.note })),
    Log: db.log.map((l) => ({ Time: l.t, Staff: l.staff, Action: l.action, Detail: l.detail }))
  };
}

/* ---------- the action table: name -> [minimum role level, function, changes data?] ---------- */

export const ACTIONS = {
  bootstrap: [1, (db, now, me) => bootstrap(db, now, me), false],
  checkout: [1, checkout, true], checkin: [1, checkin, true], reportIssue: [1, reportIssue, true], issueAction: [1, issueAction, true],
  logWaste: [1, logWaste, true], postNote: [1, postNote, true], receiveOrder: [1, receiveOrder, true],
  voidCheckout: [2, voidCheckout, true], clearRepair: [2, clearRepair, true], receive: [2, receive, true], submitCount: [2, submitCount, true],
  placeOrder: [2, placeOrder, true], updateOrder: [2, updateOrder, true],
  reports: [3, reports, false], adminData: [3, (db, now) => adminData(db, now), false], exportData: [3, (db) => exportData(db), false],
  saveItem: [3, saveItem, true], saveGame: [3, saveGame, true], saveStaff: [3, saveStaff, true], saveSetting: [3, saveSetting, true]
};

/* ---------- a new database ---------- */

export function emptyDb() {
  return { schema: SCHEMA, sample: false, settings: Object.assign({}, DEFAULT_SETTINGS), staff: [], sessions: {}, items: [], games: [],
           checkouts: [], movements: [], orders: [], issues: [], notes: [], log: [] };
}
