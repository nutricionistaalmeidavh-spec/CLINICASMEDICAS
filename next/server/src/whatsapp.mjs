/** Confirmação de consulta pelo WhatsApp oficial (Cloud API da Meta). A mensagem nunca diz a especialidade. */
import crypto from 'node:crypto';
import { addDays, localDate, toTime } from '../../domain/time.mjs';
import { HttpError, bad, conflict, missing, text } from './errors.mjs';
import { atomic, audit, uid } from './db.mjs';
import { setStatus } from './agenda.mjs';
import { waNumber } from './insights.mjs';
import { readSecret, writeSecret } from './invoices.mjs';
import { readSettings } from './team.mjs';
const SYSTEM = { id: 'whatsapp', role: 'reception', professionalId: null };
export function waConfig(ctx) { const c = readSecret(ctx, 'whatsapp'); return c ? { phoneNumberId: c.phoneNumberId, template: c.template, language: c.language, version: c.version, auto: c.auto, verifyToken: c.verifyToken, hasToken: Boolean(c.token), hasSecret: Boolean(c.appSecret) } : { phoneNumberId: '', template: 'confirmar_consulta', language: 'pt_BR', version: 'v24.0', auto: false, verifyToken: '', hasToken: false, hasSecret: false }; }
export function saveWa(ctx, body) {
  const old = readSecret(ctx, 'whatsapp') ?? {}, c = { phoneNumberId: text(body.phoneNumberId, 'ID do número', { max: 40, required: true }), template: text(body.template, 'Nome do modelo', { max: 120, required: true }), language: text(body.language, 'Idioma', { max: 10 }) || 'pt_BR', version: text(body.version, 'Versão', { max: 8 }) || 'v24.0', auto: body.auto === true, token: body.token || old.token || '', appSecret: body.appSecret || old.appSecret || '', verifyToken: old.verifyToken ?? crypto.randomBytes(18).toString('base64url') };
  if (!/^\d+$/.test(c.phoneNumberId)) bad('O ID do número só tem números'); if (!/^v\d+\.\d+$/.test(c.version)) bad('Versão inválida'); if (!/^[a-z0-9_]+$/.test(c.template)) bad('O nome do modelo usa letras minúsculas, números e _'); if (!c.token) bad('Cole o token de acesso'); writeSecret(ctx, 'whatsapp', c); audit(ctx, 'WHATSAPP_CONFIGURED', 'settings', 'whatsapp', { auto: c.auto }); return waConfig(ctx);
}
const target = (ctx, id) => ctx.db.prepare("SELECT a.*,COALESCE(NULLIF(p.social_name,''),p.name) AS name,COALESCE(NULLIF(p.mobile,''),p.phone) AS tel,p.wa_opt_in FROM appointment a JOIN patient p ON p.id=a.patient_id WHERE a.id=?").get(id) ?? missing('Atendimento não encontrado');
export async function sendConfirm(ctx, appointmentId, fetchImpl) {
  const c = readSecret(ctx, 'whatsapp'); if (!c?.token) bad('Configure o WhatsApp em Ajustes');
  const { id, a, to } = atomic(ctx.db, () => {
    const a = target(ctx, appointmentId), to = waNumber(a.tel); if (!['scheduled', 'confirmed'].includes(a.status)) bad('Este atendimento não está mais marcado'); if (!a.wa_opt_in) bad('O paciente ainda não autorizou mensagens. Marque isso no cadastro.'); if (!to) bad('O celular precisa ter DDD'); if (ctx.db.prepare("SELECT 1 FROM message WHERE appointment_id=? AND kind='confirm' AND status<>'failed'").get(a.id)) conflict('ALREADY_SENT', 'A confirmação já foi enviada');
    const id = uid(); ctx.db.prepare("INSERT INTO message(id,patient_id,appointment_id,kind,phone,status,created_by,created_at,updated_at) VALUES (?,?,?,'confirm',?,'sending',?,?,?)").run(id, a.patient_id, a.id, to, ctx.user.id, ctx.stamp(), ctx.stamp()); return { id, a, to };
  });
  const params = [a.name.split(/\s+/)[0], readSettings(ctx.db).clinicName, a.date.split('-').reverse().join('/'), toTime(a.start_min)].map(t => ({ type: 'text', text: t })); let r, b = {};
  try { r = await fetchImpl(`https://graph.facebook.com/${c.version}/${c.phoneNumberId}/messages`, { method: 'POST', headers: { authorization: `Bearer ${c.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template', template: { name: c.template, language: { code: c.language }, components: [{ type: 'body', parameters: params }] } }), signal: AbortSignal.timeout(15_000) }); b = await r.json().catch(() => ({})); } catch { /* sem resposta */ }
  const wamid = b.messages?.[0]?.id, why = !r ? 'Sem resposta da Meta. Confira a internet.' : String(b.error?.message ?? `Erro ${r.status}`).slice(0, 300);
  ctx.db.prepare('UPDATE message SET status=?,wa_id=?,error=?,updated_at=? WHERE id=?').run(wamid ? 'sent' : 'failed', wamid ?? null, wamid ? '' : why, ctx.stamp(), id); audit(ctx, 'MESSAGE_SENT', 'message', id, { ok: Boolean(wamid) }); if (!wamid) throw new HttpError(502, 'WHATSAPP', `A mensagem não saiu. ${why}`); return messages(ctx, appointmentId);
}
export const messages = (ctx, appointmentId) => ctx.db.prepare('SELECT id,kind,status,error,answer,created_at AS createdAt FROM message WHERE appointment_id=? ORDER BY created_at DESC').all(appointmentId);
/** Depois das 9h, confirma os atendimentos do dia seguinte de quem autorizou. */
export async function autoConfirm(ctx, fetchImpl) { if (!readSecret(ctx, 'whatsapp')?.auto || ctx.now().getHours() < 9) return 0; const c = { ...ctx, user: SYSTEM }; let n = 0; for (const { id } of ctx.db.prepare("SELECT a.id FROM appointment a JOIN patient p ON p.id=a.patient_id WHERE a.date=? AND a.status='scheduled' AND p.wa_opt_in IS NOT NULL AND NOT EXISTS (SELECT 1 FROM message m WHERE m.appointment_id=a.id) LIMIT 100").all(addDays(localDate(ctx.now()), 1))) try { await sendConfirm(c, id, fetchImpl); n += 1; } catch (e) { console.error('WhatsApp:', e.message); } return n; }
export function verifyHook(ctx, q) { const c = readSecret(ctx, 'whatsapp'); if (!c || q.get('hub.mode') !== 'subscribe' || q.get('hub.verify_token') !== c.verifyToken) throw new HttpError(403, 'HOOK', 'Não autorizado'); return String(q.get('hub.challenge') ?? '').slice(0, 200); }
const RANK = { sending: 0, sent: 1, delivered: 2, read: 3, failed: 4 };
export function hook(ctx, raw, signature) {
  const c = readSecret(ctx, 'whatsapp'); if (!c?.appSecret) throw new HttpError(403, 'HOOK', 'Não autorizado'); const want = Buffer.from(`sha256=${crypto.createHmac('sha256', c.appSecret).update(raw).digest('hex')}`), got = Buffer.from(String(signature ?? '')); if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) throw new HttpError(403, 'HOOK', 'Assinatura inválida');
  let b; try { b = JSON.parse(raw); } catch { bad('JSON inválido'); } const sys = { ...ctx, user: SYSTEM };
  for (const v of (b.entry ?? []).flatMap(e => e.changes ?? []).map(x => x.value ?? {})) {
    for (const s of v.statuses ?? []) { const m = ctx.db.prepare('SELECT id,status FROM message WHERE wa_id=?').get(String(s.id)); if (m && RANK[s.status] > RANK[m.status]) ctx.db.prepare('UPDATE message SET status=?,error=?,updated_at=? WHERE id=?').run(s.status, String(s.errors?.[0]?.title ?? '').slice(0, 300), ctx.stamp(), m.id); }
    for (const x of v.messages ?? []) {
      const m = x.context?.id && ctx.db.prepare("SELECT * FROM message WHERE wa_id=? AND kind='confirm'").get(String(x.context.id)); if (!m || !String(x.from).endsWith(m.phone.slice(-8))) continue;
      const said = String(x.button?.text ?? x.interactive?.button_reply?.title ?? x.text?.body ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), no = /\bnao\b|cancel|desmarc|remarc/.test(said), yes = !no && /\bsim\b|confirm/.test(said); if (!yes && !no) continue;
      ctx.db.prepare('UPDATE message SET answer=?,updated_at=? WHERE id=?').run(yes ? 'yes' : 'no', ctx.stamp(), m.id); const a = target(ctx, m.appointment_id); if (yes && a.status === 'scheduled') setStatus(sys, a.id, { status: 'confirmed', revision: a.revision });
    }
  }
}
/** Quem respondeu que não vem. Desmarcar é decisão da recepção, que conversa antes. */
export const declined = ctx => ctx.db.prepare("SELECT a.id,a.date,a.start_min s,COALESCE(NULLIF(p.social_name,''),p.name) AS name FROM message m JOIN appointment a ON a.id=m.appointment_id JOIN patient p ON p.id=a.patient_id WHERE m.answer='no' AND a.status IN ('scheduled','confirmed') AND a.date>=? ORDER BY a.date,a.start_min").all(localDate(ctx.now())).map(a => ({ id: a.id, date: a.date, start: toTime(a.s), patientName: a.name }));
