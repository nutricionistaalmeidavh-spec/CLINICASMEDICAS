/** Nota de serviço pela Focus NFe, usando o módulo fiscal que já existia. Só sai quando alguém pede. */
import { createFocusClient, fiscal } from '../../domain/legacy-rules.mjs';
import { digits } from '../../domain/people.mjs';
import { bad, conflict, missing, oneOf, text } from './errors.mjs';
import { atomic, audit, uid } from './db.mjs';
import { getCharge } from './finance.mjs';
import { payerCpf } from './patients.mjs';
import { readSettings } from './team.mjs';

export const readSecret = (ctx, name) => ctx.vault.open(ctx.db.prepare('SELECT sealed FROM secret WHERE name=?').get(name)?.sealed, `secret:${name}`);
export const writeSecret = (ctx, name, v) => ctx.db.prepare('INSERT INTO secret VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET sealed=excluded.sealed,updated_at=excluded.updated_at').run(name, ctx.vault.seal(v, `secret:${name}`), ctx.stamp());
/** O token nunca volta para a tela: só se sabe que existe. */
export function fiscalConfig(ctx) { const c = readSecret(ctx, 'fiscal'); return c ? { ...c, token: undefined, hasToken: Boolean(c.token) } : { hasToken: false, environment: 'homologation', cityCode: '', simples: '1', nationalCode: '', nbs: '', issRate: '', issKind: '1', service: 'Serviços de saúde' }; }
export function saveFiscal(ctx, body) {
  const old = readSecret(ctx, 'fiscal') ?? {}, token = body.token ? text(body.token, 'Token', { max: 512 }) : old.token ?? '';
  const v = { token, environment: oneOf(body.environment, ['homologation', 'production'], 'Ambiente'), cityCode: digits(body.cityCode), simples: oneOf(String(body.simples), ['1', '2', '3'], 'Simples Nacional'), nationalCode: digits(body.nationalCode), nbs: digits(body.nbs), issRate: text(String(body.issRate ?? ''), 'Alíquota', { max: 6 }).replace(',', '.'), issKind: oneOf(String(body.issKind ?? '1'), ['1', '2', '3', '4'], 'Tributação do ISS'), service: text(body.service, 'Descrição do serviço', { max: 300, required: true }) };
  if (v.cityCode.length !== 7) bad('O código do município tem 7 números (IBGE)'); if (v.nationalCode.length !== 6) bad('O código de tributação nacional tem 6 números'); if (v.issRate && !(Number(v.issRate) >= 0 && Number(v.issRate) <= 5)) bad('Alíquota do ISS inválida');
  writeSecret(ctx, 'fiscal', v); audit(ctx, 'FISCAL_CONFIGURED', 'settings', 'fiscal', { environment: v.environment }); return fiscalConfig(ctx);
}
function readResult(r) {
  const d = r.data ?? {}, st = String(d.status ?? ''), msg = (Array.isArray(d.erros) ? d.erros.map(e => e.mensagem ?? e.codigo).join('; ') : '') || d.mensagem || d.mensagem_sefaz || r.error || '';
  const status = /cancelad/.test(st) ? 'cancelled' : /autorizad/.test(st) && !/nao|não|erro/.test(st) ? 'issued' : /process/.test(st) ? 'processing' : r.ok ? 'processing' : 'error';
  return { status, number: String(d.numero ?? ''), url: /^https:\/\//.test(d.url ?? d.url_danfse ?? '') ? d.url ?? d.url_danfse : '', message: String(msg).slice(0, 500) };
}
const view = i => ({ id: i.id, chargeId: i.charge_id, status: i.status, number: i.number, url: i.url, message: i.message, amountCents: i.amount_cents, createdAt: i.created_at, environment: i.environment });
const connection = c => ({ provider: 'focus', environment: c.environment, documentType: 'nfsen', token: c.token });
const apply = (ctx, id, r) => ctx.db.prepare('UPDATE invoice SET status=?,number=COALESCE(NULLIF(?,\'\'),number),url=COALESCE(NULLIF(?,\'\'),url),message=?,updated_at=? WHERE id=?').run(r.status, r.number, r.url, r.message, ctx.stamp(), id);
const load = (ctx, id) => ctx.db.prepare('SELECT * FROM invoice WHERE id=?').get(id) ?? missing('Nota não encontrada');
/**
 * A nota é reservada no banco antes de sair daqui. Se a rede cair no meio, ela fica "processando" e a
 * consulta pela mesma referência resolve: nunca se manda uma segunda nota às cegas.
 */
export async function issue(ctx, chargeId, fetchImpl) {
  const c = readSecret(ctx, 'fiscal'), s = readSettings(ctx.db); if (!c?.token) bad('Configure a nota fiscal em Ajustes'); if (digits(s.cnpj).length !== 14) bad('Preencha o CNPJ da clínica em Ajustes');
  const { inv, payload } = atomic(ctx.db, () => {
    const ch = getCharge(ctx, chargeId); if (ch.status !== 'paid') bad('Emita a nota depois de receber o valor todo');
    if (ctx.db.prepare("SELECT 1 FROM invoice WHERE charge_id=? AND status IN ('sending','processing','issued')").get(chargeId)) conflict('INVOICE_EXISTS', 'Esta cobrança já tem nota');
    const p = ch.patientId ? ctx.db.prepare('SELECT * FROM patient WHERE id=?').get(ch.patientId) : null, now = ctx.now(), id = uid(), offset = -now.getTimezoneOffset(), pad = n => String(Math.floor(Math.abs(n))).padStart(2, '0');
    let payload; try {
      payload = fiscal.buildNationalNfsePayload({ dataEmissao: `${ctx.stamp().replace(' ', 'T')}${offset < 0 ? '-' : '+'}${pad(offset / 60)}:${pad(offset % 60)}`, dataCompetencia: ctx.stamp().slice(0, 10), codigoMunicipioEmissora: c.cityCode, cnpjPrestador: s.cnpj, codigoOpcaoSimplesNacional: c.simples, codigoMunicipioPrestacao: c.cityCode, codigoTributacaoNacionalIss: c.nationalCode, codigoNbs: c.nbs, descricaoServico: c.service, valorServico: ch.amountCents / 100, tributacaoIss: c.issKind, aliquotaIss: c.issRate, cpfTomador: p ? payerCpf(p) : '', nomeTomador: p ? (p.payer_kind === 'self' ? p.name : p.payer_kind === 'guardian' ? p.guardian_name : p.payer_name) : '', emailTomador: p?.email });
    } catch (e) { bad(e.message); }
    ctx.db.prepare("INSERT INTO invoice(id,charge_id,reference,environment,status,amount_cents,created_by,created_at,updated_at) VALUES (?,?,?,?,'sending',?,?,?,?)").run(id, chargeId, id.replace(/-/g, ''), c.environment, ch.amountCents, ctx.user.id, ctx.stamp(), ctx.stamp());
    audit(ctx, 'INVOICE_SENT', 'invoice', id, { cents: ch.amountCents, environment: c.environment }); return { inv: load(ctx, id), payload };
  });
  const r = await createFocusClient({ fetchImpl }).emit({ connection: connection(c), documentType: 'nfsen', reference: inv.reference, payload });
  apply(ctx, inv.id, r.status === 0 ? { status: 'processing', number: '', url: '', message: 'Sem resposta da Focus. Consulte de novo em instantes.' } : readResult(r));
  return view(load(ctx, inv.id));
}
export async function refresh(ctx, id, fetchImpl) {
  const i = load(ctx, id), c = readSecret(ctx, 'fiscal'); if (!c?.token) bad('Configure a nota fiscal em Ajustes'); if (c.environment !== i.environment) bad('Esta nota é de outro ambiente');
  const r = await createFocusClient({ fetchImpl }).query({ connection: connection(c), documentType: 'nfsen', reference: i.reference });
  if (r.status === 0) bad(r.error); apply(ctx, id, r.status === 404 ? { status: 'error', number: '', url: '', message: 'A nota não chegou à Focus. Pode emitir de novo.' } : readResult(r)); return view(load(ctx, id));
}
export async function cancel(ctx, id, body, fetchImpl) {
  const i = load(ctx, id), c = readSecret(ctx, 'fiscal'), why = text(body.reason, 'Justificativa', { max: 255, required: true }); if (why.length < 15) bad('Escreva a justificativa com pelo menos 15 letras'); if (i.status !== 'issued') bad('Só nota emitida pode ser cancelada'); if (!c?.token || c.environment !== i.environment) bad('A configuração fiscal mudou desde esta nota');
  const r = await createFocusClient({ fetchImpl }).cancel({ connection: connection(c), documentType: 'nfsen', reference: i.reference, justification: why }), x = readResult(r);
  if (!r.ok) bad(x.message || 'A nota não foi cancelada'); apply(ctx, id, { ...x, status: x.status === 'cancelled' ? 'cancelled' : i.status }); audit(ctx, 'INVOICE_CANCELLED', 'invoice', id); return view(load(ctx, id));
}
export const list = ctx => ctx.db.prepare('SELECT * FROM invoice ORDER BY created_at DESC LIMIT 200').all().map(view);
