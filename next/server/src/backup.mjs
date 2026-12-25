/**
 * Backup em um arquivo só, cifrado com a senha escolhida: banco, chave do cofre e anexos.
 * Escrito em fluxo, para clínica com muitos anexos não estourar a memória.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { bad, missing } from './errors.mjs';
import { migrations } from './db.mjs';

const MAGIC = Buffer.from('PLENNUS2'), KDF = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const NAME = /^clinica-[\w-]+\.plbackup$/;
const keyOf = (password, salt) => crypto.scryptSync(password, salt, 32, KDF);
const stampName = d => d.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');

export async function createBackup(ctx, password) {
  if (typeof password !== 'string' || password.length < 10) bad('A senha do backup precisa ter pelo menos 10 caracteres');
  fs.mkdirSync(ctx.backupsDir, { recursive: true, mode: 0o700 });
  const temp = path.join(ctx.backupsDir, `.tmp-${crypto.randomUUID()}`), copy = `${temp}.db`, fileName = `clinica-${stampName(ctx.now())}-${crypto.randomBytes(2).toString('hex')}.plbackup`;
  ctx.db.prepare('VACUUM INTO ?').run(copy);
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', keyOf(password, salt), iv), out = fs.createWriteStream(temp, { mode: 0o600 });
  const push = async b => { const c = cipher.update(b); if (c.length && !out.write(c)) await once(out, 'drain'); };
  const entry = async (name, size, chunks) => { const h = Buffer.from(JSON.stringify({ name, size })), l = Buffer.alloc(4); l.writeUInt32BE(h.length); await push(l); await push(h); for await (const c of chunks) await push(c); };
  try {
    out.write(Buffer.concat([MAGIC, salt, iv]));
    await entry('vault', 32, [ctx.vault.key]);
    await entry('clinic.db', fs.statSync(copy).size, fs.createReadStream(copy));
    // Só entram os anexos que a cópia do banco conhece.
    const snap = new DatabaseSync(copy, { readOnly: true }), ids = snap.prepare('SELECT id FROM attachment').all().map(r => r.id); snap.close();
    for (const id of ids) { const f = path.join(ctx.filesDir, id); if (!fs.existsSync(f)) throw new Error(`Anexo ${id} não está no disco`); await entry(`files/${id}`, fs.statSync(f).size, fs.createReadStream(f)); }
    cipher.final(); out.end(cipher.getAuthTag()); await once(out, 'finish');
    fs.renameSync(temp, path.join(ctx.backupsDir, fileName));
  } finally { out.destroy(); fs.rmSync(copy, { force: true }); fs.rmSync(temp, { force: true }); }
  return { fileName, size: fs.statSync(path.join(ctx.backupsDir, fileName)).size };
}
export const listBackups = ctx => (fs.existsSync(ctx.backupsDir) ? fs.readdirSync(ctx.backupsDir) : []).filter(f => NAME.test(f)).map(f => { const s = fs.statSync(path.join(ctx.backupsDir, f)); return { fileName: f, size: s.size, createdAt: s.mtime.toISOString() }; }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** Abre e confere o backup inteiro em uma pasta à parte. Os dados em uso só são trocados na próxima abertura. */
export async function stageRestore(ctx, fileName, password) {
  if (!NAME.test(fileName ?? '')) bad('Arquivo de backup inválido');
  const file = path.join(ctx.backupsDir, fileName); if (!fs.existsSync(file)) missing('Backup não encontrado');
  const size = fs.statSync(file).size, fd = fs.openSync(file, 'r'), head = Buffer.alloc(36), tag = Buffer.alloc(16), stage = path.join(ctx.dataDir, 'restore-tmp');
  try {
    fs.readSync(fd, head, 0, 36, 0);
    if (size < 60 || !head.subarray(0, 8).equals(MAGIC)) bad('Este arquivo não é um backup do sistema');
    fs.readSync(fd, tag, 0, 16, size - 16);
    const d = crypto.createDecipheriv('aes-256-gcm', keyOf(String(password ?? ''), head.subarray(8, 24)), head.subarray(24, 36)); d.setAuthTag(tag);
    fs.rmSync(stage, { recursive: true, force: true }); fs.mkdirSync(path.join(stage, 'files'), { recursive: true, mode: 0o700 });
    let buf = Buffer.alloc(0), current = null, key = null, wrong = false;
    const eat = () => {
      for (;;) {
        if (current) {
          const n = Math.min(current.left, buf.length), part = buf.subarray(0, n);
          if (current.name === 'vault') key = Buffer.concat([key ?? Buffer.alloc(0), part]); else if (n) fs.writeSync(current.fd, part);
          buf = buf.subarray(n); current.left -= n;
          if (current.left) return;
          if (current.fd) fs.closeSync(current.fd);
          current = null;
        }
        if (buf.length < 4) return;
        const l = buf.readUInt32BE(0); if (l > 500) { wrong = true; return; }
        if (buf.length < 4 + l) return;
        let h; try { h = JSON.parse(buf.subarray(4, 4 + l)); } catch { wrong = true; return; }
        if (!/^(vault|clinic\.db|files\/[0-9a-f-]{36})$/.test(h.name) || !Number.isSafeInteger(h.size)) { wrong = true; return; }
        buf = buf.subarray(4 + l); current = { name: h.name, left: h.size, fd: h.name === 'vault' ? null : fs.openSync(path.join(stage, h.name), 'w', 0o600) };
      }
    };
    for await (const c of fs.createReadStream(file, { start: 36, end: size - 17 })) { const plain = d.update(c); buf = Buffer.concat([buf, plain]); eat(); if (wrong) break; }
    try { if (wrong) throw 0; d.final(); } catch { bad('Senha errada ou arquivo danificado. Nada foi alterado.'); }
    if (current || !key || key.length !== 32) bad('O backup está incompleto. Nada foi alterado.');
    const db = new DatabaseSync(path.join(stage, 'clinic.db'));
    try {
      if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') bad('O banco dentro do backup está danificado');
      if (db.prepare('SELECT MAX(version) v FROM schema_migrations').get().v > migrations().at(-1).version) bad('Este backup é de uma versão mais nova. Atualize o sistema antes.');
      for (const { id } of db.prepare('SELECT id FROM attachment').all()) if (!fs.existsSync(path.join(stage, 'files', id))) bad('Faltam anexos dentro do backup');
    } finally { db.close(); }
    ctx.writeKey(stage, key);
    const ready = path.join(ctx.dataDir, 'restore-ready');
    fs.rmSync(ready, { recursive: true, force: true }); fs.renameSync(stage, ready);
    return { restartRequired: true };
  } finally { fs.closeSync(fd); fs.rmSync(stage, { recursive: true, force: true }); }
}
/** Na abertura: guarda os dados atuais em uma pasta própria e põe os restaurados no lugar. */
export function applyRestore(dataDir, now) {
  const ready = path.join(dataDir, 'restore-ready');
  if (!fs.existsSync(ready)) return null;
  const old = path.join(dataDir, `antes-da-restauracao-${stampName(now)}`); fs.mkdirSync(old, { recursive: true, mode: 0o700 });
  for (const f of ['clinic.db', 'clinic.db-wal', 'clinic.db-shm', 'vault.key', 'files']) {
    const from = path.join(dataDir, f), next = path.join(ready, f);
    // Se a troca parou no meio na abertura anterior, o que já foi trocado não volta para a pasta antiga.
    if (fs.existsSync(from) && (fs.existsSync(next) || f.startsWith('clinic.db-'))) fs.renameSync(from, path.join(old, f));
    if (fs.existsSync(next)) fs.renameSync(next, from);
  }
  fs.rmSync(ready, { recursive: true, force: true });
  return path.basename(old);
}
/** Cópia diária do banco neste computador. Protege contra erro, não contra perda do computador. */
export function dailySnapshot(ctx, before = false) {
  const dir = path.join(ctx.dataDir, 'snapshots'), d = ctx.now(), name = `${before ? 'antes-de-atualizar' : 'diario'}-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.db`;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (before || !fs.existsSync(path.join(dir, name))) { const t = path.join(dir, `.tmp-${crypto.randomUUID()}`); ctx.db.prepare('VACUUM INTO ?').run(t); fs.chmodSync(t, 0o600); fs.renameSync(t, path.join(dir, name)); }
  for (const f of fs.readdirSync(dir).filter(f => /^antes-/.test(f)).sort().slice(0, -3)) fs.rmSync(path.join(dir, f));
  for (const f of fs.readdirSync(dir).filter(f => /^diario-/.test(f)).sort().slice(0, -14)) fs.rmSync(path.join(dir, f));
  ctx.db.prepare("DELETE FROM command_log WHERE created_at < datetime('now','localtime','-3 days')").run();
}
