/** Backup cifrado de todo dia, em uma pasta escolhida: HD externo, pen drive ou pasta de nuvem. */
import fs from 'node:fs';
import path from 'node:path';
import { bad, text } from './errors.mjs';
import { audit } from './db.mjs';
import { createBackup } from './backup.mjs';
import { readSecret, writeSecret } from './invoices.mjs';
const KEEP = 14, AUTO = /^clinica-automatico-\d{8}-\d{6}\.plbackup$/;
export function autoStatus(ctx) { const c = readSecret(ctx, 'auto-backup'); return c ? { on: c.on, dir: c.dir, lastAt: c.lastAt ?? null, error: c.error ?? '' } : { on: false, dir: '', lastAt: null, error: '' }; }
export function saveAuto(ctx, body) {
  const old = readSecret(ctx, 'auto-backup') ?? {}, dir = text(body.dir ?? old.dir, 'Pasta', { max: 500 }), password = body.password || old.password; if (body.on) {
    if (!dir || !path.isAbsolute(dir)) bad('Escolha a pasta do backup'); if (typeof password !== 'string' || password.length < 10) bad('A senha do backup precisa ter pelo menos 10 caracteres'); if (path.resolve(dir).startsWith(path.resolve(ctx.dataDir))) bad('Escolha uma pasta fora dos dados do sistema, de preferência em outro disco');
    try { fs.mkdirSync(dir, { recursive: true }); const t = path.join(dir, `.teste-${process.pid}`); fs.writeFileSync(t, ''); fs.rmSync(t); } catch { bad('Não consegui gravar nesta pasta'); }
  }
  writeSecret(ctx, 'auto-backup', { ...old, on: body.on === true, dir, password, error: '' }); audit(ctx, 'AUTO_BACKUP_CONFIGURED', 'backup', null, { on: body.on === true }); return autoStatus(ctx);
}
export async function runAuto(ctx, force = false) {
  const c = readSecret(ctx, 'auto-backup'), today = ctx.stamp().slice(0, 10); if (!c?.on || (!force && c.lastAt?.slice(0, 10) === today)) return autoStatus(ctx);
  let made; try {
    made = path.join(ctx.backupsDir, (await createBackup(ctx, c.password)).fileName); if (!fs.existsSync(c.dir)) throw new Error('A pasta do backup não está disponível. O disco externo está ligado?');
    const name = `clinica-automatico-${ctx.stamp().replace(/[-:]/g, '').replace(' ', '-')}.plbackup`, target = path.join(c.dir, name); fs.copyFileSync(made, `${target}.tmp`); if (fs.statSync(`${target}.tmp`).size !== fs.statSync(made).size) throw new Error('A cópia ficou incompleta'); fs.renameSync(`${target}.tmp`, target);
    for (const f of fs.readdirSync(c.dir).filter(f => AUTO.test(f)).sort().slice(0, -KEEP)) fs.rmSync(path.join(c.dir, f));
    writeSecret(ctx, 'auto-backup', { ...readSecret(ctx, 'auto-backup'), lastAt: ctx.stamp(), error: '' });
  } catch (e) { writeSecret(ctx, 'auto-backup', { ...readSecret(ctx, 'auto-backup'), error: /pasta|incompleta/.test(e.message) ? e.message : 'O backup automático falhou. Confira o espaço em disco e a pasta.' }); console.error('Backup automático:', e.message); } finally { if (made) fs.rmSync(made, { force: true }); }
  return autoStatus(ctx);
}
