/** Acesso pelo Wi-Fi da clínica: HTTPS com certificado próprio e aparelhos pareados por código. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generate } from 'selfsigned';
import { HttpError, missing, text } from './errors.mjs';
import { audit, uid } from './db.mjs';

export function isLocalAddress(addr = '') {
  const a = addr.replace(/^::ffff:/i, '').toLowerCase(), v4 = a.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (a === '::1') return true;
  if (v4) { const p = Number(v4[1]), q = Number(v4[2]); return p === 10 || p === 127 || (p === 192 && q === 168) || (p === 172 && q >= 16 && q <= 31) || (p === 169 && q === 254); }
  return /^(fe[89ab]|f[cd])/.test(a);
}
export const lanAddresses = () => Object.values(os.networkInterfaces()).flat().filter(i => i?.family === 'IPv4' && !i.internal && isLocalAddress(i.address)).map(i => i.address);

/** O certificado só muda quando o endereço do computador muda, para o celular não avisar à toa. */
export async function certificate(dir, vault) {
  const file = path.join(dir, 'lan-cert.json'), ips = [...new Set(['127.0.0.1', ...lanAddresses()])];
  if (fs.existsSync(file)) {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (ips.every(ip => saved.ips.includes(ip)) && new Date(saved.until) > new Date(Date.now() + 30 * 864e5)) try { return { cert: saved.cert, key: vault.open(saved.key, 'lan-cert'), fingerprint: fingerprint(saved.cert) }; } catch { /* backup de outro computador: gera um novo */ }
  }
  const until = new Date(Date.now() + 800 * 864e5);
  const c = await generate([{ name: 'commonName', value: 'ArtiSys Clinica' }], { algorithm: 'sha256', keySize: 2048, notAfterDate: until, extensions: [{ name: 'basicConstraints', cA: false }, { name: 'keyUsage', digitalSignature: true, keyEncipherment: true }, { name: 'extKeyUsage', serverAuth: true }, { name: 'subjectAltName', altNames: ips.map(ip => ({ type: 7, ip })) }] });
  fs.writeFileSync(file, JSON.stringify({ ips, until, cert: c.cert, key: vault.seal(c.private, 'lan-cert') }), { mode: 0o600 });
  return { cert: c.cert, key: c.private, fingerprint: fingerprint(c.cert) };
}
const fingerprint = pem => new crypto.X509Certificate(pem).fingerprint256;

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', sha = v => crypto.createHash('sha256').update(v).digest('hex');
const view = d => ({ id: d.id, name: d.name, createdAt: d.created_at, lastSeenAt: d.last_seen_at, revoked: Boolean(d.revoked_at) });
export function createPairing(db, now) {
  let open = null;
  return {
    start(ctx) {
      open = { code: Array.from({ length: 8 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join(''), by: ctx.user.id, until: now().getTime() + 10 * 60_000, tries: 0 };
      audit(ctx, 'PAIRING_STARTED', 'device', null);
      return { code: open.code, expiresAt: new Date(open.until).toISOString() };
    },
    /** Uso único, dez minutos e no máximo dez tentativas: depois disso é preciso gerar outro código. */
    finish(ctx, body) {
      const given = String(body?.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!open || open.until < now().getTime()) throw new HttpError(403, 'PAIRING_CLOSED', 'Este código venceu. Peça outro no computador da clínica.');
      if (given !== open.code) { if ((open.tries += 1) >= 10) open = null; throw new HttpError(403, 'PAIRING_WRONG', 'Código incorreto'); }
      const name = text(body.name, 'Nome do aparelho', { max: 60, required: true }), token = crypto.randomBytes(32).toString('base64url'), id = uid(), by = open.by;
      open = null;
      db.prepare('INSERT INTO device(id,name,token_hash,paired_by,created_at) VALUES (?,?,?,?,?)').run(id, name, sha(token), by, ctx.stamp());
      audit(ctx, 'DEVICE_PAIRED', 'device', id);
      return token;
    },
    check(token, stamp) {
      const d = token && db.prepare('SELECT * FROM device WHERE token_hash=? AND revoked_at IS NULL').get(sha(token));
      if (!d) return null;
      if ((d.last_seen_at ?? '').slice(0, 15) !== stamp.slice(0, 15)) db.prepare('UPDATE device SET last_seen_at=? WHERE id=?').run(stamp, d.id);
      return d.id;
    },
    list: () => db.prepare('SELECT * FROM device ORDER BY revoked_at IS NOT NULL, created_at DESC').all().map(view),
    revoke(ctx, id) { if (!db.prepare('UPDATE device SET revoked_at=? WHERE id=? AND revoked_at IS NULL').run(ctx.stamp(), id).changes) missing('Aparelho não encontrado'); audit(ctx, 'DEVICE_REVOKED', 'device', id); },
  };
}
