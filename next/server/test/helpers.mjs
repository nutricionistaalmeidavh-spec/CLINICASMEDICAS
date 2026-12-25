import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.mjs';
import { PASSWORD, seed } from '../../demo/seed.mjs';
export const cmd = () => crypto.randomUUID();
export const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pc-test-'));
/** Quarta-feira, 9h. */
export const clock = (start = new Date(2026, 5, 10, 9, 0, 0)) => { let t = start; const f = () => new Date(t); f.set = (...a) => { t = new Date(...a); }; return f; };
export function client(url) {
  const jar = {}, u = new URL(url), lib = u.protocol === 'https:' ? https : http;
  const call = (method, route, body, { headers = {}, raw } = {}) => new Promise((ok, no) => {
    const data = raw ?? (method === 'GET' ? null : JSON.stringify(body ?? {}));
    const req = lib.request(`${url}${route}`, { method, rejectUnauthorized: false, headers: { ...(data ? { 'content-type': raw ? 'application/octet-stream' : 'application/json', 'content-length': Buffer.byteLength(data) } : {}), cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), ...headers } }, res => {
      const out = []; res.on('data', c => out.push(c)).on('end', () => {
        for (const c of res.headers['set-cookie'] ?? []) { const [k, v] = c.split(';')[0].split('='); jar[k] = v; }
        const buf = Buffer.concat(out), json = (res.headers['content-type'] ?? '').startsWith('application/json');
        ok({ status: res.statusCode, headers: res.headers, body: json ? JSON.parse(buf) : buf });
      });
    });
    req.on('error', no); if (data) req.write(data); req.end();
  });
  const c = { call, jar, get: r => call('GET', r), post: (r, b) => call('POST', r, { commandId: cmd(), ...b }), put: (r, b) => call('PUT', r, { commandId: cmd(), ...b }), patch: (r, b) => call('PATCH', r, { commandId: cmd(), ...b }), del: r => call('DELETE', r, { commandId: cmd() }),
    async login(username, password = PASSWORD) { const r = await call('POST', '/api/login', { username, password }); if (r.status !== 200) throw new Error(`${r.status} ${r.body.message}`); return c; } };
  return c;
}
export async function start({ dir = tmp(), now = clock(), withSeed = true, ...rest } = {}) {
  const app = await createApp({ dataDir: dir, now, ...rest }), data = withSeed ? await seed(app) : null, url = await app.listen({ lanPort: 0 });
  return { app, dir, now, data, url, as: u => client(url).login(u) };
}
