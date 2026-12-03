// Starts a local Netlify Blobs server and points the API at it.
import { BlobsServer } from '@netlify/blobs/server';
import { getStore } from '@netlify/blobs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handle, useStore } from '../netlify/functions/api.mjs';

export async function start() {
  const dir = mkdtempSync(join(tmpdir(), 'blobs-'));
  const server = new BlobsServer({ directory: dir, token: 'test-token' });
  const { port } = await server.start();
  const st = getStore({ name: 'aggie-ale', siteID: 'test-site', token: 'test-token', apiURL: 'http://localhost:' + port, consistency: 'strong' });
  // The local server checks the version tag and then writes in two steps, so two saves can slip
  // between them. Netlify's real service does both atomically; serialising writes here gives the
  // same guarantee so the tests exercise our retry logic, not the local server's race.
  let chain = Promise.resolve();
  const atomic = Object.create(st);
  atomic.setJSON = (...a) => { const p = chain.then(() => st.setJSON(...a)); chain = p.catch(() => {}); return p; };
  atomic.getWithMetadata = (...a) => st.getWithMetadata(...a);
  atomic.getMetadata = (...a) => st.getMetadata(...a);
  useStore(atomic);
  const api = async (action, args, token, v) => {
    const res = await handle(new Request('http://x/api', { method: 'POST', body: JSON.stringify({ action, args, token, v }) }));
    const body = await res.json();
    return Object.assign({ status: res.status }, body);
  };
  return { server, st, api, port };
}
