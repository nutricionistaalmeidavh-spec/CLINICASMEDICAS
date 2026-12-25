/**
 * Cofre: cifra o conteúdo clínico com AES-256-GCM. A chave fica fora do banco, em vault.key.
 * No aplicativo Windows, ela é protegida pelo próprio sistema operacional (protector).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function createVault(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Chave do cofre inválida');
  const encrypt = (plain, context) => {
    const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
    c.setAAD(Buffer.from(context));
    const body = Buffer.concat([c.update(plain), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]);
  };
  const decrypt = (packed, context) => {
    const d = crypto.createDecipheriv('aes-256-gcm', key, packed.subarray(0, 12));
    d.setAAD(Buffer.from(context)); d.setAuthTag(packed.subarray(12, 28));
    return Buffer.concat([d.update(packed.subarray(28)), d.final()]);
  };
  return {
    key, encrypt, decrypt,
    /** O contexto amarra o texto à linha dele: copiar o valor para outra linha não abre. */
    seal: (value, context) => `v1:${encrypt(Buffer.from(JSON.stringify(value)), context).toString('base64')}`,
    open: (sealed, context) => sealed ? JSON.parse(decrypt(Buffer.from(sealed.slice(3), 'base64'), context).toString()) : null,
  };
}

const plainProtector = { kind: 'file', protect: key => key.toString('base64'), unprotect: data => Buffer.from(data, 'base64') };

export function loadVault(dir, { protector = plainProtector, databaseExists = false } = {}) {
  const file = path.join(dir, 'vault.key');
  if (!fs.existsSync(file)) {
    // Criar uma chave nova com um banco já em uso deixaria os prontuários ilegíveis para sempre.
    if (databaseExists) throw new Error('A chave do cofre (vault.key) sumiu. Nada foi alterado. Restaure um backup.');
    writeKey(dir, crypto.randomBytes(32), protector);
  }
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (saved.kind !== protector.kind) throw new Error('A chave do cofre foi protegida de outra forma neste computador. Restaure um backup.');
  return createVault(protector.unprotect(saved.data));
}
export function writeKey(dir, key, protector = plainProtector) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'vault.key'), temp = `${file}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ kind: protector.kind, data: protector.protect(key) }), { mode: 0o600 });
  fs.renameSync(temp, file);
}
