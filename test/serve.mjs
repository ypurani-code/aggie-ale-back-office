// Local copy of the site for testing: serves public/ and sends /api to the function.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { start } from './harness.mjs';
const { server: blobs } = await start();
const { handle } = await import('../netlify/functions/api.mjs');
const port = Number(process.env.PORT || 8888);
createServer(async (req, res) => {
  if (req.url.startsWith('/api')) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await handle(new Request('http://x/api', { method: req.method, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined }));
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(await r.text()); return;
  }
  try { const html = await readFile(new URL('../public/index.html', import.meta.url)); res.writeHead(200, { 'content-type': 'text/html' }); res.end(html); }
  catch (e) { res.writeHead(404); res.end(); }
}).listen(port, () => console.log('http://localhost:' + port));
