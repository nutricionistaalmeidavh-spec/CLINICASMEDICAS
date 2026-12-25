/** Configurações da clínica, profissionais, salas, procedimentos e bloqueios de agenda. */
import { PROFESSIONS, digits, profession, validCpf } from '../../domain/people.mjs';
import { isDate, toMinutes, toTime } from '../../domain/time.mjs';
import { GRANTS } from '../../domain/access.mjs';
import { pixKey } from '../../domain/money.mjs';
import { bad, forbidden, int, missing, oneOf, rule, text } from './errors.mjs';
import { audit, checkRevision, uid } from './db.mjs';

const DEFAULTS = { clinicName: '', cnpj: '', address: '', city: '', phone: '', openTime: '07:00', closeTime: '20:00', slotMinutes: 30, returnDays: 30, cancelNoticeHours: 24, shareRecords: false, lanEnabled: false, pixKey: '', pixName: '', receptionFinance: {}, cnes: '', bookingEnabled: false, bookingDays: 30, bookingMinHours: 12, remoteEnabled: false, remoteHost: '' };
export function readSettings(db) { const r = db.prepare('SELECT * FROM settings WHERE id=1').get(); return { ...DEFAULTS, ...JSON.parse(r.data_json), revision: r.revision }; }
export function updateSettings(ctx, body) {
  const now = readSettings(ctx.db); checkRevision(now, body.revision);
  const next = {};
  for (const [k, label, max] of [['clinicName', 'Nome da clínica', 120], ['cnpj', 'CNPJ', 20], ['address', 'Endereço', 200], ['city', 'Cidade', 100], ['phone', 'Telefone', 40]])
    next[k] = body[k] === undefined ? now[k] : text(body[k], label, { max, required: k === 'clinicName' });
  for (const k of ['openTime', 'closeTime']) { next[k] = body[k] ?? now[k]; if (toMinutes(next[k]) === null) bad('Horário da clínica inválido'); }
  if (toMinutes(next.openTime) >= toMinutes(next.closeTime)) bad('A clínica precisa abrir antes de fechar');
  next.slotMinutes = oneOf(body.slotMinutes ?? now.slotMinutes, [10, 15, 20, 30, 60], 'Intervalo da agenda');
  next.returnDays = int(body.returnDays ?? now.returnDays, 'Prazo de retorno', { max: 365 });
  next.cancelNoticeHours = int(body.cancelNoticeHours ?? now.cancelNoticeHours, 'Prazo para desmarcar', { max: 168 });
  next.pixKey = body.pixKey === undefined ? now.pixKey : body.pixKey ? rule(() => pixKey(body.pixKey)) : '';
  next.pixName = body.pixName === undefined ? now.pixName : text(body.pixName, 'Nome no Pix', { max: 25 });
  next.receptionFinance = body.receptionFinance === undefined ? now.receptionFinance : Object.fromEntries(Object.keys(GRANTS).map(k => [k, body.receptionFinance?.[k] === true]));
  next.cnes = digits(body.cnes ?? now.cnes); if (next.cnes && next.cnes.length !== 7) bad('O CNES tem 7 números');
  next.bookingDays = int(body.bookingDays ?? now.bookingDays, 'Até quantos dias à frente', { min: 1, max: 180 }); next.bookingMinHours = int(body.bookingMinHours ?? now.bookingMinHours, 'Antecedência mínima', { max: 168 });
  next.remoteHost = String(body.remoteHost ?? now.remoteHost).trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/.*$/, ''); if (next.remoteHost && !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(next.remoteHost)) bad('Endereço de fora inválido. Exemplo: clinica.seudominio.com.br');
  if ((body.remoteEnabled ?? now.remoteEnabled) && !next.remoteHost) bad('Escreva o endereço usado de fora antes de ligar');
  for (const k of ['shareRecords', 'lanEnabled', 'bookingEnabled', 'remoteEnabled']) { next[k] = body[k] ?? now[k]; if (typeof next[k] !== 'boolean') bad('Opção inválida'); }
  ctx.db.prepare('UPDATE settings SET data_json=?, revision=revision+1 WHERE id=1').run(JSON.stringify(next));
  audit(ctx, 'SETTINGS_UPDATED', 'settings', '1', { changed: Object.keys(next).filter(k => JSON.stringify(next[k]) !== JSON.stringify(now[k])), ...(JSON.stringify(next.receptionFinance) !== JSON.stringify(now.receptionFinance) ? { receptionFinance: next.receptionFinance } : {}) });
  return readSettings(ctx.db);
}

const COLORS = ['teal', 'blue', 'grape', 'orange', 'green', 'pink', 'cyan', 'indigo', 'lime', 'violet'];
const showHours = h => Object.fromEntries(Object.entries(JSON.parse(h)).map(([d, list]) => [d, list.map(p => ({ start: toTime(p.start), end: p.end === 1440 ? '24:00' : toTime(p.end) }))]));
export const professionalView = r => ({ id: r.id, name: r.name, profession: r.profession, professionLabel: profession(r.profession).label, specialty: r.specialty, council: r.council, registry: r.registry, phone: r.phone, color: r.color,
  defaultMinutes: r.default_minutes, defaultPriceCents: r.default_price_cents, noShowCharges: r.no_show_charges === 1, payoutBp: r.payout_bp, cpf: r.cpf, receitaSaude: r.receita_saude === 1, receitaRegistry: r.receita_registry, councilUf: r.council_uf, cbo: r.cbo, onlineBooking: r.online_booking === 1, hours: showHours(r.hours_json), active: r.active === 1, revision: r.revision });
export function listProfessionals(ctx, all = false) {
  const rows = ctx.db.prepare(`SELECT * FROM professional ${all ? '' : 'WHERE active=1'} ORDER BY name COLLATE NOCASE`).all().map(professionalView);
  // Repasse é assunto de quem administra e do próprio profissional.
  return rows.map(p => ['admin', 'manager'].includes(ctx.user.role) || p.id === ctx.user.professionalId ? p : { ...p, payoutBp: undefined, cpf: undefined });
}
function parseHours(hours) {
  const out = {};
  for (const [day, list] of Object.entries(hours ?? {})) {
    if (!/^[0-6]$/.test(day) || !Array.isArray(list) || list.length > 4) bad('Jornada inválida');
    const periods = list.map(p => ({ start: toMinutes(p.start), end: p.end === '24:00' ? 1440 : toMinutes(p.end) })).sort((a, b) => a.start - b.start);
    periods.forEach((p, i) => { if (p.start === null || p.end === null || p.end <= p.start || (i && p.start < periods[i - 1].end)) bad('Jornada: confira os horários de início e fim'); });
    if (periods.length) out[day] = periods;
  }
  return JSON.stringify(out);
}
export function saveProfessional(ctx, id, body) {
  const { db } = ctx, old = id ? db.prepare('SELECT * FROM professional WHERE id=?').get(id) ?? missing('Profissional não encontrado') : null;
  if (old) checkRevision(old, body.revision);
  oneOf(body.profession, PROFESSIONS.map(p => p.id), 'Profissão');
  const v = { name: text(body.name, 'Nome', { max: 120, required: true }), profession: body.profession, specialty: text(body.specialty, 'Especialidade'), council: text(body.council, 'Conselho', { max: 20 }),
    registry: text(body.registry, 'Número do registro', { max: 30 }), phone: text(body.phone, 'Telefone', { max: 30 }), color: oneOf(body.color ?? 'teal', COLORS, 'Cor'),
    default_minutes: int(body.defaultMinutes ?? 30, 'Duração padrão', { min: 5, max: 480 }), default_price_cents: int(body.defaultPriceCents, 'Valor padrão', { optional: true }),
    no_show_charges: body.noShowCharges ? 1 : 0, payout_bp: int(body.payoutBp ?? 0, 'Repasse', { max: 10000 }), hours_json: parseHours(body.hours), active: body.active === false ? 0 : 1,
    cpf: digits(body.cpf ?? old?.cpf), receita_saude: (body.receitaSaude ?? old?.receita_saude === 1) ? 1 : 0, receita_registry: text(body.receitaRegistry ?? old?.receita_registry, 'Registro no Receita Saúde', { max: 15 }), council_uf: text(body.councilUf ?? old?.council_uf, 'Estado do conselho', { max: 2 }).toUpperCase(), cbo: digits(body.cbo ?? old?.cbo).slice(0, 6), online_booking: (body.onlineBooking ?? old?.online_booking === 1) ? 1 : 0 };
  if (v.cpf && !validCpf(v.cpf)) bad('CPF do profissional: confira os números');
  const keys = Object.keys(v), key = id ?? uid();
  if (old) db.prepare(`UPDATE professional SET ${keys.map(k => `${k}=?`).join(',')},revision=revision+1 WHERE id=?`).run(...Object.values(v), key);
  else db.prepare(`INSERT INTO professional(id,created_at,${keys.join(',')}) VALUES (?,?,${keys.map(() => '?').join(',')})`).run(key, ctx.stamp(), ...Object.values(v));
  audit(ctx, old ? 'PROFESSIONAL_UPDATED' : 'PROFESSIONAL_CREATED', 'professional', key);
  return professionalView(db.prepare('SELECT * FROM professional WHERE id=?').get(key));
}

export const roomView = r => ({ id: r.id, name: r.name, active: r.active === 1, revision: r.revision });
export const procedureView = r => ({ id: r.id, name: r.name, minutes: r.minutes, priceCents: r.price_cents, tuss: r.tuss, active: r.active === 1, revision: r.revision });
const SIMPLE = {
  room: { view: roomView, parse: b => ({ name: text(b.name, 'Nome da sala', { max: 60, required: true }) }) },
  procedure_type: { view: procedureView, parse: b => ({ name: text(b.name, 'Nome do procedimento', { max: 120, required: true }), minutes: int(b.minutes, 'Duração', { min: 5, max: 480, optional: true }), price_cents: int(b.priceCents, 'Valor', { optional: true }), tuss: digits(b.tuss).slice(0, 10) }) },
  document_template: { view: r => ({ id: r.id, name: r.name, body: r.body, active: r.active === 1, revision: r.revision }), parse: b => ({ name: text(b.name, 'Nome do modelo', { max: 120, required: true }), body: text(b.body, 'Texto do modelo', { max: 20_000, required: true }) }) },
};
export const listSimple = (ctx, table, all) => ctx.db.prepare(`SELECT * FROM ${table} ${all ? '' : 'WHERE active=1'} ORDER BY name COLLATE NOCASE`).all().map(SIMPLE[table].view);
export function saveSimple(ctx, table, id, body) {
  const { db } = ctx, { parse, view } = SIMPLE[table], v = { ...parse(body), active: body.active === false ? 0 : 1 }, keys = Object.keys(v), key = id ?? uid();
  if (id) { checkRevision(db.prepare(`SELECT revision FROM ${table} WHERE id=?`).get(id) ?? missing(), body.revision); db.prepare(`UPDATE ${table} SET ${keys.map(k => `${k}=?`).join(',')},revision=revision+1 WHERE id=?`).run(...Object.values(v), id); }
  else db.prepare(`INSERT INTO ${table}(id,${keys.join(',')}) VALUES (?,${keys.map(() => '?').join(',')})`).run(key, ...Object.values(v));
  audit(ctx, id ? 'CATALOG_UPDATED' : 'CATALOG_CREATED', table, key);
  return view(db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(key));
}

export const blockView = b => ({ id: b.id, professionalId: b.professional_id, dateFrom: b.date_from, dateTo: b.date_to, weekday: b.weekday, start: b.start_min, end: b.end_min, reason: b.reason });
export const listBlocks = (ctx, from, to) => ctx.db.prepare('SELECT * FROM schedule_block WHERE date_to>=? AND date_from<=? ORDER BY date_from').all(from, to).map(blockView)
  .filter(b => ctx.user.role !== 'professional' || !b.professionalId || b.professionalId === ctx.user.professionalId);
export function addBlock(ctx, body) {
  const own = ctx.user.role === 'professional';
  const professionalId = own ? ctx.user.professionalId : body.professionalId || null;
  if (professionalId && !ctx.db.prepare('SELECT 1 FROM professional WHERE id=?').get(professionalId)) bad('Profissional inválido');
  if (!isDate(body.dateFrom) || !isDate(body.dateTo) || body.dateTo < body.dateFrom) bad('Confira as datas do bloqueio');
  const start = body.start ? toMinutes(body.start) : null, end = body.end ? toMinutes(body.end) : null;
  if ((body.start && start === null) || (body.end && end === null) || (start === null) !== (end === null) || (start !== null && end <= start)) bad('Confira os horários do bloqueio');
  const id = uid(), weekday = int(body.weekday, 'Dia da semana', { max: 6, optional: true });
  ctx.db.prepare('INSERT INTO schedule_block VALUES (?,?,?,?,?,?,?,?,?,?)').run(id, professionalId, body.dateFrom, body.dateTo, weekday, start, end, text(body.reason, 'Motivo', { max: 120, required: true }), ctx.user.id, ctx.stamp());
  audit(ctx, 'BLOCK_CREATED', 'block', id);
  return blockView(ctx.db.prepare('SELECT * FROM schedule_block WHERE id=?').get(id));
}
export function removeBlock(ctx, id) {
  const b = ctx.db.prepare('SELECT * FROM schedule_block WHERE id=?').get(id) ?? missing('Bloqueio não encontrado');
  if (ctx.user.role === 'professional' && b.professional_id !== ctx.user.professionalId) forbidden();
  ctx.db.prepare('DELETE FROM schedule_block WHERE id=?').run(id);
  audit(ctx, 'BLOCK_REMOVED', 'block', id);
}
