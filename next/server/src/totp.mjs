/** Código de seis números do aplicativo autenticador (RFC 6238, SHA-1, 30 segundos). */
import crypto from 'node:crypto';
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const newSecret = () => Array.from(crypto.randomBytes(32), b => B32[b & 31]).join('');
const decode = s => { let bits = ''; for (const c of s) bits += B32.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))); };
export function codeAt(secret, step) { const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(step)); const h = crypto.createHmac('sha1', decode(secret)).update(m).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0'); }
/** Aceita um passo antes ou depois, e cada código uma vez só. Devolve o passo usado. */
export function verifyTotp(secret, code, ms, last = 0) { const c = String(code ?? '').replace(/\D/g, ''), now = Math.floor(ms / 30_000); if (c.length !== 6) return null; for (const s of [now, now - 1, now + 1]) if (s > last && crypto.timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(c))) return s; return null; }
