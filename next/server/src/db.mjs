/** SQLite local com um único escritor. Migrações versionadas, com cópia do banco antes de cada uma. */
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError, bad, conflict } from './errors.mjs';

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
export const uid = () => crypto.randomUUID();
export const migrations = () => fs.readdirSync(dir).filter(f => /^\d{3}_\w+\.sql$/.test(f)).sort().map(f => ({ version: Number(f.slice(0, 3)), file: path.join(dir, f) }));

export function schemaVersion(db) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE name='schema_migrations'").get() ? db.prepare('SELECT MAX(version) v FROM schema_migrations').get().v ?? 0 : 0;
}
export function openDatabase(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON;');
    const current = schemaVersion(db), pending = migrations().filter(m => m.version > current);
    if (current > migrations().at(-1).version) throw new Error('Este banco é de uma versão mais nova do sistema. Atualize o aplicativo.');
    if (current > 0 && pending.length) {
      const target = path.join(path.dirname(file), 'snapshots', `antes-da-versao-${pending[0].version}-${Date.now()}.db`);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      db.prepare('VACUUM INTO ?').run(target);
    }
    for (const m of pending) atomic(db, () => db.exec(fs.readFileSync(m.file, 'utf8')));
  } catch (e) { db.close(); throw e; }
  try { fs.chmodSync(file, 0o600); } catch { /* Windows */ }
  return db;
}
export function atomic(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch { /* já encerrada */ } throw e; }
}
/**
 * Comando atômico e idempotente. O mesmo commandId repetido (clique duplo, rede instável)
 * devolve a primeira resposta em vez de gravar de novo.
 */
export function command(ctx, route, body, fn, status = 200) {
  const { db, vault, user } = ctx, id = body?.commandId;
  if (typeof id !== 'string' || !/^[\w-]{8,64}$/.test(id)) bad('commandId inválido');
  const hash = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
  return atomic(db, () => {
    const seen = db.prepare('SELECT * FROM command_log WHERE command_id=?').get(id);
    if (seen) {
      if (seen.actor_id !== user.id || seen.route !== route || seen.body_hash !== hash) conflict('COMMAND_REUSED', 'Este comando já foi usado');
      return { status: seen.status, body: vault.open(seen.response_sealed, `command:${id}`) };
    }
    const result = fn() ?? { ok: true };
    db.prepare('INSERT INTO command_log VALUES (?,?,?,?,?,?,?)').run(id, user.id, route, hash, status, vault.seal(result, `command:${id}`), ctx.stamp());
    return { status, body: result };
  });
}
export function checkRevision(row, revision) {
  if (row.revision !== revision) throw new HttpError(409, 'STALE', 'Outra pessoa alterou isto agora há pouco. Recarregue e confira antes de salvar.');
}
/** Detalhe da auditoria nunca leva conteúdo clínico: só ids, campos e números. */
export function audit(ctx, action, entity, entityId, detail = {}) {
  ctx.db.prepare('INSERT INTO audit_log(at,actor_id,action,entity,entity_id,detail_json) VALUES (?,?,?,?,?,?)').run(ctx.stamp(), ctx.user?.id ?? 'system', action, entity, entityId ?? null, JSON.stringify(detail));
}
