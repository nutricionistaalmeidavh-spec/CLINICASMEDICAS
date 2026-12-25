/** Contas e sessões. Senhas com scrypt; sessões só em memória, com expiração por inatividade. */
import crypto from 'node:crypto';
import { ROLES } from '../../domain/access.mjs';
import { HttpError, bad, conflict, missing, oneOf, text } from './errors.mjs';
import { audit, uid } from './db.mjs';
import { newSecret, verifyTotp } from './totp.mjs';

const IDLE_MS = 8 * 3600_000, MAX_MS = 16 * 3600_000, LOCK_MS = 60_000, TRIES = 5;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const scrypt = (password, salt) => crypto.scryptSync(password, Buffer.from(salt, 'hex'), 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const MIN_PASSWORD = 10;
function checkPassword(p) {
  if (typeof p !== 'string' || p.length < MIN_PASSWORD || p.length > 128) bad(`A senha precisa ter de ${MIN_PASSWORD} a 128 caracteres`);
  if (/^(.)\1+$/.test(p) || /^(0123456789|1234567890|senha12345)$/i.test(p)) bad('Escolha uma senha menos óbvia');
  return p;
}
const view = r => ({ id: r.id, username: r.username, displayName: r.display_name, role: r.role, professionalId: r.professional_id, mustChange: r.must_change === 1, enabled: r.enabled === 1, remote: r.remote === 1, totp: Boolean(r.totp_sealed) });

export function createAuth(db, now, vault) {
  const sessions = new Map(), failures = new Map(), setup = new Map();
  const decoySalt = crypto.randomBytes(16).toString('hex');
  const get = id => db.prepare('SELECT * FROM operator_account WHERE id=?').get(id);
  const configured = () => db.prepare('SELECT COUNT(*) n FROM operator_account WHERE enabled=1').get().n > 0;
  const setPassword = (id, password, mustChange = 0) => {
    const salt = crypto.randomBytes(16).toString('hex');
    db.prepare('UPDATE operator_account SET password_salt=?,password_hash=?,legacy_sha256=NULL,must_change=? WHERE id=?').run(salt, scrypt(checkPassword(password), salt), mustChange, id);
  };
  const dropSessions = (operatorId, except) => { for (const [k, s] of sessions) if (s.operatorId === operatorId && k !== except) sessions.delete(k); };

  function insert(ctx, { username, password, displayName, role, professionalId = null, mustChange = 0 }) {
    if (typeof username !== 'string' || !/^[a-zA-Z0-9._-]{3,40}$/.test(username)) bad('O usuário precisa ter de 3 a 40 letras ou números, sem espaço');
    oneOf(role, Object.keys(ROLES), 'Perfil');
    const name = text(displayName, 'Nome', { max: 120, required: true });
    if (db.prepare('SELECT 1 FROM operator_account WHERE username=?').get(username)) conflict('USERNAME_TAKEN', 'Já existe uma conta com este usuário');
    if (role === 'professional') {
      if (!professionalId || !db.prepare('SELECT 1 FROM professional WHERE id=?').get(professionalId)) bad('Escolha o profissional desta conta');
      if (db.prepare('SELECT 1 FROM operator_account WHERE professional_id=?').get(professionalId)) conflict('PROFESSIONAL_TAKEN', 'Este profissional já tem uma conta');
    } else professionalId = null;
    const id = uid(), salt = crypto.randomBytes(16).toString('hex');
    db.prepare('INSERT INTO operator_account(id,username,display_name,role,professional_id,password_salt,password_hash,must_change,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, username, name, role, professionalId, salt, scrypt(checkPassword(password), salt), mustChange, ctx.stamp());
    audit(ctx, 'OPERATOR_CREATED', 'operator', id, { role });
    return view(get(id));
  }
  function verify(username, password) {
    const key = String(username ?? '').trim().toLowerCase().slice(0, 60), t = now().getTime(), f = failures.get(key);
    if (f?.until > t) throw new HttpError(429, 'LOCKED', 'Muitas tentativas. Espere um minuto e tente de novo.');
    const row = db.prepare('SELECT * FROM operator_account WHERE username=? AND enabled=1').get(key);
    const supplied = String(password ?? '').slice(0, 256);
    let ok = false;
    if (row?.password_hash) ok = same(scrypt(supplied, row.password_salt), row.password_hash);
    else { scrypt(supplied, decoySalt); ok = Boolean(row?.legacy_sha256) && same(sha(supplied), row.legacy_sha256); }
    if (!ok) {
      if (failures.size > 5000) failures.clear();
      const n = (f?.n ?? 0) + 1;
      failures.set(key, { n: n >= TRIES ? 0 : n, until: n >= TRIES ? t + LOCK_MS : 0 });
      throw new HttpError(401, 'BAD_CREDENTIALS', 'Usuário ou senha incorretos');
    }
    failures.delete(key);
    // Conta vinda do sistema antigo: troca o hash fraco pelo atual no primeiro acesso certo.
    if (row.legacy_sha256) {
      if (supplied.length >= MIN_PASSWORD) setPassword(row.id, supplied); else db.prepare('UPDATE operator_account SET must_change=1 WHERE id=?').run(row.id);
    }
    return get(row.id);
  }
  function start(row, channel) {
    const token = crypto.randomBytes(32).toString('base64url'), t = now().getTime();
    sessions.set(sha(token), { operatorId: row.id, channel, createdAt: t, seenAt: t });
    return token;
  }
  function current(token, channel) {
    if (!token) return null;
    const key = sha(token), s = sessions.get(key), t = now().getTime();
    if (!s || s.channel !== channel) return null;
    const row = get(s.operatorId);
    if (!row?.enabled || t - s.seenAt > IDLE_MS || t - s.createdAt > MAX_MS) { sessions.delete(key); return null; }
    s.seenAt = t;
    return view(row);
  }
  return {
    /** Entrar de fora: conta liberada, senha e código do autenticador, que vale uma vez só. */
    remoteCheck(row, code) {
      const key = `totp:${row.id}`, t = now().getTime(), f = failures.get(key); if (f?.until > t) throw new HttpError(429, 'LOCKED', 'Muitas tentativas. Espere um minuto e tente de novo.');
      if (!row.remote || !row.totp_sealed) throw new HttpError(403, 'REMOTE_OFF', 'Esta conta não está liberada para uso fora da clínica');
      const step = verifyTotp(vault.open(row.totp_sealed, `totp:${row.id}`), code, t, row.totp_last);
      if (step === null) { const n = (f?.n ?? 0) + 1; failures.set(key, { n: n >= TRIES ? 0 : n, until: n >= TRIES ? t + LOCK_MS : 0 }); throw new HttpError(401, 'TOTP', code ? 'Código incorreto ou já usado' : 'Digite o código do aplicativo autenticador'); }
      failures.delete(key); db.prepare('UPDATE operator_account SET totp_last=? WHERE id=?').run(step, row.id);
    },
    totpStart(ctx) { const secret = newSecret(); setup.set(ctx.user.id, secret); return { secret, uri: `otpauth://totp/${encodeURIComponent(`ArtiSys Clínica:${ctx.user.username}`)}?secret=${secret}&issuer=${encodeURIComponent('ArtiSys Clínica')}` }; },
    totpConfirm(ctx, { code, password }) { verify(ctx.user.username, password); const secret = setup.get(ctx.user.id) ?? bad('Comece de novo'), step = verifyTotp(secret, code, now().getTime()); if (step === null) bad('Código incorreto. Confira a hora do celular.'); setup.delete(ctx.user.id); db.prepare('UPDATE operator_account SET totp_sealed=?,totp_last=? WHERE id=?').run(vault.seal(secret, `totp:${ctx.user.id}`), step, ctx.user.id); audit(ctx, 'TOTP_ON', 'operator', ctx.user.id); return { ok: true }; },
    configured, insert, verify, start, current, dropSessions,
    logout: token => token && sessions.delete(sha(token)),
    list: () => db.prepare('SELECT * FROM operator_account ORDER BY display_name COLLATE NOCASE').all().map(view),
    changePassword(ctx, { current: old, next }, token) {
      const row = verify(ctx.user.username, old);
      if (old === next) bad('A nova senha precisa ser diferente da atual');
      setPassword(row.id, next); dropSessions(row.id, sha(token));
      audit(ctx, 'PASSWORD_CHANGED', 'operator', row.id);
      return { ok: true };
    },
    update(ctx, id, body) {
      const row = get(id) ?? missing('Conta não encontrada');
      if (body.enabled === false) {
        if (id === ctx.user.id) bad('Você não pode desativar a própria conta');
        if (row.role === 'admin' && db.prepare("SELECT COUNT(*) n FROM operator_account WHERE role='admin' AND enabled=1").get().n <= 1) bad('A clínica precisa de pelo menos um administrador ativo');
      }
      if (typeof body.enabled === 'boolean') db.prepare('UPDATE operator_account SET enabled=? WHERE id=?').run(body.enabled ? 1 : 0, id);
      if (typeof body.remote === 'boolean') { if (body.remote && !row.totp_sealed) bad('Antes, a pessoa precisa ligar a verificação em duas etapas em Minha conta'); db.prepare('UPDATE operator_account SET remote=? WHERE id=?').run(body.remote ? 1 : 0, id); }
      if (body.resetTotp === true) db.prepare('UPDATE operator_account SET totp_sealed=NULL,totp_last=0,remote=0 WHERE id=?').run(id);
      if (body.password !== undefined) setPassword(id, body.password, id === ctx.user.id ? 0 : 1);
      if (id !== ctx.user.id) dropSessions(id);
      audit(ctx, 'OPERATOR_UPDATED', 'operator', id, { enabled: body.enabled, passwordReset: body.password !== undefined, remote: body.remote, totpReset: body.resetTotp });
      return view(get(id));
    },
  };
}
