/** Agenda: marcação, séries, encaixe, bloqueios, faltas, retorno e fila de espera. */
import { BUSY, MOVABLE, blockApplies, canChangeStatus, chargesAbsence, insideHours, occurrences, seriesTargets } from '../../domain/schedule.mjs';
import { addDays, daysBetween, isDate, localDate, toMinutes, toTime } from '../../domain/time.mjs';
import { bad, conflict, forbidden, int, missing, oneOf, rule, text } from './errors.mjs';
import { audit, checkRevision, uid } from './db.mjs';
import { blockView, listBlocks, readSettings } from './team.mjs';
import { link, row as patientRow } from './patients.mjs';
import { syncAppointment } from './finance.mjs';

const SELECT = `SELECT a.*,p.name AS p_name,p.social_name AS p_social,p.mobile AS p_mobile,p.phone AS p_phone,pr.name AS pr_name,pt.name AS proc_name,ro.name AS room_name,
  (SELECT r.status FROM record r WHERE r.appointment_id=a.id) AS record_status FROM appointment a JOIN patient p ON p.id=a.patient_id JOIN professional pr ON pr.id=a.professional_id
  LEFT JOIN procedure_type pt ON pt.id=a.procedure_id LEFT JOIN room ro ON ro.id=a.room_id`;
export const view = a => ({ id: a.id, seriesId: a.series_id, seriesIndex: a.series_index, patientId: a.patient_id, patientName: a.p_social || a.p_name, patientPhone: a.p_mobile || a.p_phone, professionalId: a.professional_id, professionalName: a.pr_name,
  roomId: a.room_id, roomName: a.room_name, procedureId: a.procedure_id, procedureName: a.proc_name, date: a.date, start: toTime(a.start_min), durationMin: a.end_min - a.start_min, end: a.end_min === 1440 ? '24:00' : toTime(a.end_min), status: a.status, kind: a.kind,
  priceCents: a.price_cents, charge: a.charge === 1, overbooked: a.overbooked === 1, arrivedAt: a.arrived_at, calledAt: a.called_at, startedAt: a.started_at, cancelReason: a.cancel_reason, notes: a.notes, recordStatus: a.record_status ?? null, revision: a.revision });
const own = (ctx, professionalId) => { if (ctx.user.role === 'professional' && ctx.user.professionalId !== professionalId) forbidden('Você só mexe na sua agenda'); };
function load(ctx, id) { const a = ctx.db.prepare(`${SELECT} WHERE a.id=?`).get(id) ?? missing('Atendimento não encontrado'); own(ctx, a.professional_id); return a; }
export const get = (ctx, id) => view(load(ctx, id));

export function range(ctx, { from, to, professionalId }) {
  if (!isDate(from) || !isDate(to) || to < from || daysBetween(from, to) > 42) bad('Período inválido');
  const only = ctx.user.role === 'professional' ? ctx.user.professionalId : professionalId;
  const items = ctx.db.prepare(`${SELECT} WHERE a.date BETWEEN ? AND ? ${only ? 'AND a.professional_id=?' : ''} ORDER BY a.date,a.start_min`).all(...[from, to, only].filter(Boolean)).map(view);
  return { items, blocks: listBlocks(ctx, from, to), waiting: ctx.db.prepare("SELECT COUNT(*) n FROM waitlist WHERE status='waiting'").get().n };
}

/** Junta tudo o que impede um horário. Quem decide encaixar é a pessoa, e isso fica marcado. */
function problems(ctx, { id = null, professionalId, roomId, patientId, date, start, end }, ignore = []) {
  const { db } = ctx, out = [], busy = `status IN (${BUSY.map(s => `'${s}'`).join(',')})`, skip = new Set([id, ...ignore]);
  const hits = (col, value) => value ? db.prepare(`SELECT id,start_min,end_min FROM appointment WHERE date=? AND ${col}=? AND ${busy} AND start_min<? AND end_min>?`).all(date, value, end, start).filter(x => !skip.has(x.id)) : [];
  for (const h of hits('professional_id', professionalId)) out.push({ kind: 'professional', message: `O profissional já tem atendimento das ${toTime(h.start_min)} às ${toTime(h.end_min % 1440)}` });
  for (const h of hits('room_id', roomId)) out.push({ kind: 'room', message: `A sala já está em uso das ${toTime(h.start_min)} às ${toTime(h.end_min % 1440)}` });
  if (hits('patient_id', patientId).length) out.push({ kind: 'patient', message: 'O paciente já tem outro atendimento neste horário' });
  const pro = db.prepare('SELECT hours_json FROM professional WHERE id=?').get(professionalId);
  if (!insideHours(JSON.parse(pro.hours_json), date, start, end)) out.push({ kind: 'hours', message: 'Fora da jornada do profissional' });
  for (const b of db.prepare('SELECT * FROM schedule_block WHERE date_from<=? AND date_to>=?').all(date, date).map(blockView))
    if (blockApplies(b, { professionalId, date, start, end })) out.push({ kind: 'block', message: `Horário bloqueado: ${b.reason}` });
  return out;
}

export function returnEligibility(ctx, { patientId, professionalId, date }) {
  const days = readSettings(ctx.db).returnDays;
  const last = ctx.db.prepare("SELECT date FROM appointment WHERE patient_id=? AND professional_id=? AND status='done' AND kind='visit' AND date<=? ORDER BY date DESC LIMIT 1").get(patientId, professionalId, date);
  return { eligible: Boolean(last && daysBetween(last.date, date) <= days), lastVisit: last?.date ?? null, until: last ? addDays(last.date, days) : null, days };
}

function parse(ctx, body, old) {
  const { db } = ctx, pick = (k, col) => body[k] === undefined ? old?.[col] ?? null : body[k] || null;
  const v = { patientId: old?.patient_id ?? body.patientId, professionalId: pick('professionalId', 'professional_id'), roomId: pick('roomId', 'room_id'), procedureId: pick('procedureId', 'procedure_id') };
  own(ctx, v.professionalId);
  if (old) own(ctx, old.professional_id);
  const patient = patientRow(ctx, v.patientId ?? '');
  if (!old && !patient.active) bad('Este paciente está arquivado');
  const pro = db.prepare('SELECT * FROM professional WHERE id=?').get(v.professionalId ?? '') ?? bad('Escolha o profissional');
  if (!pro.active && pro.id !== old?.professional_id) bad('Este profissional está inativo');
  if (v.roomId && !db.prepare('SELECT 1 FROM room WHERE id=?').get(v.roomId)) bad('Sala inválida');
  const proc = v.procedureId ? db.prepare('SELECT * FROM procedure_type WHERE id=?').get(v.procedureId) ?? bad('Procedimento inválido') : null;
  v.date = body.date ?? old?.date;
  if (!isDate(v.date)) bad('Data inválida');
  v.start = body.start === undefined && old ? old.start_min : toMinutes(body.start);
  if (v.start === null || v.start % 5) bad('Horário inválido');
  const minutes = int(body.durationMin ?? (old ? old.end_min - old.start_min : proc?.minutes ?? pro.default_minutes), 'Duração', { min: 5, max: 480 });
  v.end = v.start + minutes;
  if (v.end > 1440) bad('O atendimento precisa terminar no mesmo dia');
  v.kind = oneOf(body.kind ?? old?.kind ?? 'visit', ['visit', 'return'], 'Tipo');
  v.priceCents = v.kind === 'return' ? 0 : int(body.priceCents ?? (old?.kind === 'visit' ? old.price_cents : proc?.price_cents ?? pro.default_price_cents ?? 0), 'Valor', { max: 100_000_000 });
  v.notes = body.notes === undefined && old ? old.notes : text(body.notes, 'Observação', { max: 500 });
  if (v.kind === 'return' && old?.kind !== 'return') {
    const e = returnEligibility(ctx, v);
    if (!e.eligible) conflict('RETURN_EXPIRED', e.lastVisit ? `O prazo de retorno acabou em ${e.until.split('-').reverse().join('/')}. Marque como consulta.` : 'Não há atendimento anterior com este profissional para dar retorno.', e);
  }
  return v;
}

export function create(ctx, body) {
  const { db } = ctx, v = parse(ctx, body), repeat = body.repeat ?? null;
  if (repeat && v.kind === 'return') bad('Retorno não se repete');
  const dates = repeat ? rule(() => occurrences({ start: v.date, freq: repeat.freq, interval: repeat.interval, count: repeat.count ?? null, until: repeat.until ?? null })) : [v.date];
  const found = dates.map(date => ({ date, problems: problems(ctx, { ...v, date }) })).filter(x => x.problems.length);
  if (found.length && !['overbook', 'skip'].includes(body.onConflict)) conflict('SLOT_TAKEN', found.length === 1 ? found[0].problems[0].message : `${found.length} de ${dates.length} datas têm conflito`, { conflicts: found, total: dates.length });
  const clash = new Set(found.map(x => x.date)), use = body.onConflict === 'skip' ? dates.filter(d => !clash.has(d)) : dates;
  if (!use.length) bad('Nenhuma data ficou livre');
  const t = ctx.stamp(), seriesId = repeat && use.length > 1 ? uid() : null, ids = [];
  if (seriesId) db.prepare('INSERT INTO series VALUES (?,?,?,?,?)').run(seriesId, repeat.freq, repeat.interval, ctx.user.id, t);
  use.forEach((date, i) => {
    const id = uid(); ids.push(id);
    db.prepare(`INSERT INTO appointment(id,series_id,series_index,patient_id,professional_id,room_id,procedure_id,date,start_min,end_min,kind,price_cents,overbooked,notes,created_by,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, seriesId, seriesId ? i : null, v.patientId, v.professionalId, v.roomId, v.procedureId, date, v.start, v.end, v.kind, v.priceCents, clash.has(date) ? 1 : 0, v.notes, ctx.user.id, t, t);
  });
  link(ctx, v.patientId, v.professionalId);
  if (body.waitlistId) {
    const w = db.prepare("UPDATE waitlist SET status='booked',appointment_id=?,updated_at=? WHERE id=? AND patient_id=? AND status='waiting'").run(ids[0], t, body.waitlistId, v.patientId);
    if (!w.changes) conflict('WAITLIST_CHANGED', 'Este paciente já saiu da fila');
  }
  audit(ctx, 'APPOINTMENT_CREATED', 'appointment', ids[0], { count: ids.length, overbooked: body.onConflict === 'overbook' && found.length > 0, seriesId });
  return { ...get(ctx, ids[0]), created: ids.length, skipped: dates.length - use.length };
}

const siblings = (ctx, a) => a.series_id ? ctx.db.prepare('SELECT * FROM appointment WHERE series_id=? ORDER BY series_index').all(a.series_id).map(x => ({ ...x, seriesIndex: x.series_index })) : [{ ...a, seriesIndex: 0 }];
export function update(ctx, id, body) {
  const { db } = ctx, a = load(ctx, id); checkRevision(a, body.revision);
  if (!MOVABLE.includes(a.status)) bad('Este atendimento não pode mais ser remarcado');
  const scope = a.series_id ? body.scope ?? 'one' : 'one', v = parse(ctx, body, a), today = localDate(ctx.now());
  const all = siblings(ctx, a), current = all.find(x => x.id === id), targets = rule(() => seriesTargets(all, current, scope, today));
  const shift = daysBetween(a.date, v.date), minutes = v.end - v.start;
  const plan = targets.map(t => ({ t, date: addDays(t.date, shift), start: v.start, end: v.start + minutes }));
  // Ao mudar "este e os próximos", ninguém pode ir parar no passado nem antes do que já aconteceu.
  if (scope !== 'one' && plan.some(p => p.date < today)) bad('A mudança jogaria atendimentos para uma data que já passou');
  const ignore = targets.map(t => t.id);
  const found = plan.map(p => ({ date: p.date, problems: problems(ctx, { ...v, ...p, id: p.t.id }, ignore) })).filter(x => x.problems.length);
  const moved = shift || v.start !== a.start_min || v.end !== a.end_min || v.professionalId !== a.professional_id || v.roomId !== a.room_id;
  if (moved && found.length && body.onConflict !== 'overbook') conflict('SLOT_TAKEN', found.length === 1 ? found[0].problems[0].message : `${found.length} de ${plan.length} datas têm conflito`, { conflicts: found, total: plan.length });
  const clash = new Set(found.map(x => x.date)), t = ctx.stamp();
  const run = db.prepare(`UPDATE appointment SET professional_id=?,room_id=?,procedure_id=?,date=?,start_min=?,end_min=?,kind=?,price_cents=?,notes=CASE WHEN id=? THEN ? ELSE notes END,overbooked=?,updated_at=?,revision=revision+1 WHERE id=?`);
  for (const p of plan) run.run(v.professionalId, v.roomId, v.procedureId, p.date, p.start, p.end, v.kind, v.priceCents, id, v.notes, moved ? (clash.has(p.date) ? 1 : 0) : p.t.overbooked, t, p.t.id);
  link(ctx, v.patientId, v.professionalId);
  for (const p of plan) syncAppointment(ctx, p.t.id);
  audit(ctx, 'APPOINTMENT_UPDATED', 'appointment', id, { scope, count: plan.length });
  return { ...get(ctx, id), changed: plan.length };
}

export function setStatus(ctx, id, body) {
  const { db } = ctx, a = load(ctx, id); checkRevision(a, body.revision);
  const to = body.status, now = ctx.now(), today = localDate(now), t = ctx.stamp(), scope = to === 'cancelled' && a.series_id ? body.scope ?? 'one' : 'one';
  if (!canChangeStatus(a.status, to)) bad('Esta mudança de situação não é possível');
  if (['arrived', 'called', 'in_service', 'done'].includes(to) && a.date !== today) bad('Isso só pode ser feito no dia do atendimento');
  if (to === 'no_show' && (a.date > today || (a.date === today && a.start_min > now.getHours() * 60 + now.getMinutes()))) bad('Ainda não deu o horário deste atendimento');
  const reason = to === 'cancelled' ? text(body.reason, 'Motivo', { max: 300, required: true }) : null;
  if (['scheduled'].includes(to) && ['cancelled', 'no_show'].includes(a.status)) {
    const p = problems(ctx, { id, professionalId: a.professional_id, roomId: a.room_id, patientId: a.patient_id, date: a.date, start: a.start_min, end: a.end_min }).filter(x => x.kind !== 'hours');
    if (p.length) conflict('SLOT_TAKEN', `O horário não está mais livre. ${p[0].message}.`, { conflicts: [{ date: a.date, problems: p }], total: 1 });
  }
  const pro = db.prepare('SELECT no_show_charges FROM professional WHERE id=?').get(a.professional_id), notice = readSettings(db).cancelNoticeHours;
  const all = siblings(ctx, a), targets = rule(() => seriesTargets(all, all.find(x => x.id === id), scope, today));
  for (const x of targets) {
    const [y, m, d] = x.date.split('-').map(Number), hoursAhead = (new Date(y, m - 1, d, 0, x.start_min).getTime() - now.getTime()) / 3600_000;
    const auto = x.kind !== 'return' && chargesAbsence({ status: to, noShowCharges: pro.no_show_charges === 1, hoursAhead, noticeHours: notice });
    const charge = to === 'done' ? x.kind !== 'return' : typeof body.charge === 'boolean' && ['no_show', 'cancelled'].includes(to) ? body.charge : auto;
    db.prepare(`UPDATE appointment SET status=?,charge=?,cancel_reason=?,arrived_at=CASE WHEN ?='arrived' THEN COALESCE(arrived_at,?) WHEN ? IN ('scheduled','confirmed') THEN NULL ELSE arrived_at END,
      called_at=CASE WHEN ?='called' THEN ? WHEN ? IN ('scheduled','confirmed','arrived') THEN NULL ELSE called_at END,started_at=CASE WHEN ?='in_service' THEN COALESCE(started_at,?) ELSE started_at END,
      finished_at=CASE WHEN ?='done' THEN ? ELSE finished_at END,updated_at=?,revision=revision+1 WHERE id=?`).run(to, charge ? 1 : 0, reason, to, t, to, to, t, to, to, t, to, t, t, x.id);
  }
  for (const x of targets) syncAppointment(ctx, x.id);
  audit(ctx, 'APPOINTMENT_STATUS', 'appointment', id, { from: a.status, to, scope, count: targets.length });
  return { ...get(ctx, id), changed: targets.length };
}
export function absencePreview(ctx, id) {
  const a = load(ctx, id), pro = ctx.db.prepare('SELECT no_show_charges FROM professional WHERE id=?').get(a.professional_id), [y, m, d] = a.date.split('-').map(Number);
  const hoursAhead = (new Date(y, m - 1, d, 0, a.start_min).getTime() - ctx.now().getTime()) / 3600_000, noticeHours = readSettings(ctx.db).cancelNoticeHours;
  const f = status => a.kind !== 'return' && chargesAbsence({ status, noShowCharges: pro.no_show_charges === 1, hoursAhead, noticeHours });
  return { cancelled: f('cancelled'), no_show: f('no_show'), noticeHours };
}

const WAIT = `SELECT w.*,COALESCE(NULLIF(p.social_name,''),p.name) AS patient_name,p.mobile,p.phone,pr.name AS professional_name,pt.name AS procedure_name FROM waitlist w JOIN patient p ON p.id=w.patient_id LEFT JOIN professional pr ON pr.id=w.professional_id LEFT JOIN procedure_type pt ON pt.id=w.procedure_id`;
const waitView = w => ({ id: w.id, patientId: w.patient_id, patientName: w.patient_name, phone: w.mobile || w.phone, professionalId: w.professional_id, professionalName: w.professional_name, procedureId: w.procedure_id, procedureName: w.procedure_name, preference: w.preference, createdAt: w.created_at });
export const waitlist = ctx => ctx.db.prepare(`${WAIT} WHERE w.status='waiting' ${ctx.user.role === 'professional' ? 'AND (w.professional_id IS NULL OR w.professional_id=?)' : ''} ORDER BY w.created_at`).all(...(ctx.user.role === 'professional' ? [ctx.user.professionalId] : [])).map(waitView);
export function addWaitlist(ctx, body) {
  patientRow(ctx, body.patientId ?? '');
  const proId = body.professionalId || null, procId = body.procedureId || null;
  if (proId && !ctx.db.prepare('SELECT 1 FROM professional WHERE id=?').get(proId)) bad('Profissional inválido');
  if (procId && !ctx.db.prepare('SELECT 1 FROM procedure_type WHERE id=?').get(procId)) bad('Procedimento inválido');
  if (ctx.db.prepare("SELECT 1 FROM waitlist WHERE patient_id=? AND professional_id IS ? AND status='waiting'").get(body.patientId, proId)) conflict('ALREADY_WAITING', 'Este paciente já está na fila');
  const id = uid(), t = ctx.stamp();
  ctx.db.prepare('INSERT INTO waitlist(id,patient_id,professional_id,procedure_id,preference,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(id, body.patientId, proId, procId, text(body.preference, 'Preferência'), ctx.user.id, t, t);
  audit(ctx, 'WAITLIST_ADDED', 'waitlist', id);
  return waitView(ctx.db.prepare(`${WAIT} WHERE w.id=?`).get(id));
}
export function removeWaitlist(ctx, id) {
  const r = ctx.db.prepare("UPDATE waitlist SET status='removed',updated_at=? WHERE id=? AND status='waiting'").run(ctx.stamp(), id);
  if (!r.changes) missing('Este paciente já saiu da fila');
  audit(ctx, 'WAITLIST_REMOVED', 'waitlist', id);
}
