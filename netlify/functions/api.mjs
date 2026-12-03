/**
 * The one API endpoint (/api). Every request reads the database once from
 * Netlify Blobs; every change writes it once, and only if nobody else saved in
 * between (otherwise it re-reads and tries again), so two devices can never
 * overwrite each other.
 */
import { getStore } from '@netlify/blobs';
import { ACTIONS, ROLES, UserError, bootstrap, login, logout, session, staffNames, SCHEMA } from './lib/core.mjs';
import { sampleDb } from './lib/seed.mjs';

const KEY = 'db';
let storeOverride = null;
export function useStore(s) { storeOverride = s; }
function store() { return storeOverride || getStore({ name: 'aggie-ale', consistency: 'strong' }); }

async function load(st, now) {
  let hit = await st.getWithMetadata(KEY, { type: 'json' });
  if (!hit || !hit.data) {
    await st.setJSON(KEY, sampleDb(now), { onlyIfNew: true, metadata: { by: 'Setup', what: 'created the sample data' } });
    hit = await st.getWithMetadata(KEY, { type: 'json' });
  }
  if (!hit.data.schema || hit.data.schema < SCHEMA) throw new Error('Database version ' + hit.data.schema + ' needs migrating.');
  return { db: hit.data, etag: hit.etag };
}

/** Runs fn(db) and saves, retrying if another device saved first. */
async function change(st, fn, meta) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const now = Date.now();
    const { db, etag } = await load(st, now);
    const out = fn(db, now);
    const res = await st.setJSON(KEY, db, { onlyIfMatch: etag, metadata: { by: meta.by || '', what: (typeof out === 'string' ? out : meta.what) || '' } });
    if (res.modified) return { db, now, out, v: res.etag };
    await new Promise((r) => setTimeout(r, 40 + Math.random() * 120));
  }
  throw new UserError('Several people are saving at once. Try again in a moment.', 503);
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});

export async function handle(req) {
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405);
  const raw = await req.text();
  if (raw.length > 300000) return json({ error: 'That request is too large.' }, 413);
  let body;
  try { body = JSON.parse(raw); } catch (e) { return json({ error: 'Bad request.' }, 400); }
  const action = String(body.action || ''), token = body.token, args = body.args && typeof body.args === 'object' ? body.args : {};
  const st = store();
  try {
    if (action === 'staffNames') { const now = Date.now(); const { db } = await load(st, now); return json({ data: staffNames(db, now) }); }

    if (action === 'login') {
      let result;
      const r = await change(st, (db, now) => { result = login(db, now, args.name, args.pin); return result.error ? 'missed a PIN' : 'signed in'; }, { by: String(args.name || '') });
      if (result.error) return json({ error: result.error }, 401);
      return json({ data: Object.assign(result, { boot: bootstrap(r.db, r.now, { name: result.name, role: result.role, level: ROLES[result.role] }) }), v: r.v });
    }

    if (action === 'logout') { await change(st, (db, now) => (logout(db, now, token) ? 'signed out' : 'nothing'), { by: '' }); return json({ data: true }); }

    if (action === 'ping') {
      // Cheap check every device runs every few seconds: only the version tag is read unless something changed.
      const meta = await st.getMetadata(KEY);
      if (meta && meta.etag && meta.etag === body.v) return json({ v: meta.etag });
      const now = Date.now();
      const { db, etag } = await load(st, now);
      const me = session(db, now, token);
      return json({ v: etag, by: meta && meta.metadata ? meta.metadata.by : '', what: meta && meta.metadata ? meta.metadata.what : '', data: bootstrap(db, now, me) });
    }

    const def = ACTIONS[action];
    if (!def) return json({ error: 'Unknown action.' }, 400);
    const [level, fn, writes] = def;

    if (!writes) {
      const now = Date.now();
      const { db, etag } = await load(st, now);
      const me = session(db, now, token);
      if (me.level < level) throw new UserError('Your role (' + me.role + ') cannot do that.', 403);
      return json({ data: fn(db, now, me, args), v: etag });
    }

    let me;
    const meta = { by: '' };
    const r = await change(st, (db, now) => {
      me = session(db, now, token);
      meta.by = me.name;
      if (me.level < level) throw new UserError('Your role (' + me.role + ') cannot do that.', 403);
      return fn(db, now, me, args);
    }, meta);
    return json({ data: bootstrap(r.db, r.now, session(r.db, r.now, token)), v: r.v, what: r.out, by: me.name });
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, e.status);
    console.error(action, e);
    return json({ error: 'Something went wrong on the server. Nothing was saved; try again.' }, 500);
  }
}

export default handle;
export const config = { path: '/api' };
