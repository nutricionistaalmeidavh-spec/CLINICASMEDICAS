/**
 * Licença pela Central ArtiSys. Sem manifesto de edição, nada trava. Quem veio do sistema antigo nunca é cobrado
 * por uma atualização. Sem licença, ler, exportar, fazer backup e terminar o que já foi começado continuam funcionando.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError, bad } from './errors.mjs';
export const TRIAL_DAYS = 14, PRODUCT = 'CLINICA', CENTRAL = 'https://pdv-artisys.sistema-artisys.workers.dev';
const DAY = 86_400_000;
export function readEdition(file = new URL('../../edition-manifest.json', import.meta.url)) { try { const m = JSON.parse(fs.readFileSync(file, 'utf8')); return m.edition === 'commercial' ? { edition: 'commercial', support: String(m.support ?? '') } : { edition: 'free' }; } catch { return { edition: 'free' }; } }
export function createLicense({ db, vault, now, dataDir, edition, fetchImpl, grandfathered }) {
  const idFile = path.join(dataDir, 'instalacao.json'), file = path.join(dataDir, 'licenca.bin'); let id, receipt = null;
  try { id = JSON.parse(fs.readFileSync(idFile, 'utf8')).installationId; } catch { /* primeira abertura */ }
  if (!/^clinica-[a-f0-9-]{36}$/.test(id ?? '')) { id = `clinica-${crypto.randomUUID()}`; fs.writeFileSync(idFile, JSON.stringify({ installationId: id }), { mode: 0o600 }); }
  try { const r = vault.open(fs.readFileSync(file, 'utf8'), 'license'); if (r.installationId === id && r.product === PRODUCT) receipt = r; } catch { /* sem recibo, ou recibo de outro computador */ }
  const save = r => { fs.writeFileSync(file, vault.seal(r, 'license'), { mode: 0o600 }); receipt = r; }, call = async (route, init) => { const r = await fetchImpl(CENTRAL + route, { ...init, signal: AbortSignal.timeout(10_000) }); return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) }; };
  function status() {
    const base = { installation: crypto.createHash('sha256').update(id).digest('hex').slice(0, 12).toUpperCase().match(/.{4}/g).join('-'), support: edition.support ?? '' };
    if (edition.edition !== 'commercial') return { ...base, mode: 'free', ok: true }; if (grandfathered()) return { ...base, mode: 'legacy', ok: true };
    if (receipt && !receipt.revoked && !(receipt.expiresAt && Date.parse(receipt.expiresAt) <= now().getTime())) return { ...base, mode: 'licensed', ok: true, email: receipt.email, expiresAt: receipt.expiresAt };
    if (receipt) return { ...base, mode: 'expired', ok: false, email: receipt.email };
    // O teste conta a partir da primeira conta criada, que já está no banco.
    const first = db.prepare('SELECT MIN(created_at) d FROM operator_account').get().d, left = first ? Math.ceil((new Date(first.replace(' ', 'T')).getTime() + TRIAL_DAYS * DAY - now().getTime()) / DAY) : TRIAL_DAYS;
    return left > 0 ? { ...base, mode: 'trial', ok: true, daysLeft: Math.min(left, TRIAL_DAYS) } : { ...base, mode: 'trial-over', ok: false };
  }
  return {
    status,
    guard() { if (!status().ok) throw new HttpError(402, 'LICENSE', status().mode === 'expired' ? 'A licença venceu. Os dados continuam aqui para consulta e backup. Renove em Ajustes, Licença.' : 'O período de teste acabou. Os dados continuam aqui para consulta e backup. Ative em Ajustes, Licença.'); },
    async activate({ email, code } = {}) {
      const mail = String(email ?? '').trim().toLowerCase(), c = String(code ?? '').replace(/\D/g, ''); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail) || mail.length > 254) bad('Confira o e-mail'); if (c.length !== 6) bad('O código tem 6 números');
      let r; try { r = await call('/v1/activation/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: mail, code: c, product: PRODUCT, installationId: id }) }); } catch { throw new HttpError(503, 'OFFLINE', 'Não consegui falar com a ArtiSys. Confira a internet e tente de novo.'); }
      if (!r.ok) throw new HttpError(r.status === 400 ? 400 : 503, 'LICENSE_INVALID', r.status === 400 ? 'Código inválido ou vencido. Confira o e-mail da compra ou peça outro código.' : 'Não foi possível ativar agora. Tente de novo em instantes.');
      if (r.body.product !== PRODUCT || r.body.accountEmail !== mail || !r.body.licenseId) throw new HttpError(503, 'LICENSE_INVALID', 'A resposta da ArtiSys não confere com este sistema.');
      save({ licenseId: String(r.body.licenseId), email: mail, product: PRODUCT, installationId: id, expiresAt: r.body.expiresAt || null }); return status();
    },
    /** Só uma resposta clara da Central muda algo. Rede fora nunca derruba quem já ativou. */
    async refresh() { if (edition.edition !== 'commercial' || !receipt) return; try { const r = await call(`/v1/license/status?installationId=${encodeURIComponent(id)}&product=${PRODUCT}`); if (!r.ok || typeof r.body.active !== 'boolean' || r.body.product !== PRODUCT) return; if (r.body.active !== !receipt.revoked || (r.body.active && (r.body.expiresAt || null) !== receipt.expiresAt)) save({ ...receipt, revoked: !r.body.active, ...(r.body.active ? { expiresAt: r.body.expiresAt || null } : {}) }); } catch { /* sem internet */ } },
  };
}
