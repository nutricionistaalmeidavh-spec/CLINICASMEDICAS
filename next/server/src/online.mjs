/** Horário pedido pela internet. O visitante só vê horários livres, e nada entra na agenda sem a recepção aceitar. */
import { blockApplies, overlaps } from '../../domain/schedule.mjs';
import { profession } from '../../domain/people.mjs';
import { addDays, isDate, localDate, toMinutes, toTime, weekday } from '../../domain/time.mjs';
import { HttpError, bad, conflict, missing, text } from './errors.mjs';
import { audit, uid } from './db.mjs';
import * as agenda from './agenda.mjs';
import * as patients from './patients.mjs';
import { blockView, readSettings } from './team.mjs';
const on = ctx => { const s = readSettings(ctx.db); if (!s.bookingEnabled) missing('O agendamento pela internet está desligado'); return s; };
export function publicClinic(ctx) { const s = on(ctx); return { clinicName: s.clinicName, phone: s.phone, address: [s.address, s.city].filter(Boolean).join(', '), days: s.bookingDays, professionals: ctx.db.prepare('SELECT id,name,profession,specialty,default_minutes m FROM professional WHERE active=1 AND online_booking=1 ORDER BY name').all().map(p => ({ id: p.id, name: p.name, title: p.specialty || profession(p.profession).label, minutes: p.m })) }; }
export function slots(ctx, professionalId, date) {
  const s = on(ctx), p = ctx.db.prepare('SELECT * FROM professional WHERE id=? AND active=1 AND online_booking=1').get(professionalId ?? '') ?? missing('Profissional não encontrado'), now = ctx.now(), today = localDate(now); if (!isDate(date) || date < today || date > addDays(today, s.bookingDays)) return [];
  const periods = JSON.parse(p.hours_json)[weekday(date)] ?? [], step = p.default_minutes, soon = new Date(now.getTime() + s.bookingMinHours * 3600_000), first = localDate(soon) > date ? 1440 : localDate(soon) === date ? soon.getHours() * 60 + soon.getMinutes() : 0;
  const busy = [...ctx.db.prepare("SELECT start_min s,end_min e FROM appointment WHERE professional_id=? AND date=? AND status NOT IN ('cancelled','no_show')").all(p.id, date), ...ctx.db.prepare("SELECT start_min s,start_min+duration e FROM booking_request WHERE professional_id=? AND date=? AND status='pending'").all(p.id, date)], blocks = ctx.db.prepare('SELECT * FROM schedule_block WHERE date_from<=? AND date_to>=?').all(date, date).map(blockView), out = [];
  for (const h of periods) for (let t = h.start; t + step <= h.end; t += step) if (t >= first && !busy.some(b => overlaps(t, t + step, b.s, b.e)) && !blocks.some(b => blockApplies(b, { professionalId: p.id, date, start: t, end: t + step }))) out.push(toTime(t));
  return out;
}
/** Limites simples em memória: um visitante não enche a fila, e todos juntos também não. */
export function createLimiter(now) { const hits = new Map(); return (key, max, ms) => { const t = now().getTime(), l = (hits.get(key) ?? []).filter(x => t - x < ms); if (l.length >= max) throw new HttpError(429, 'SLOW_DOWN', 'Muitos pedidos agora. Tente mais tarde ou ligue para a clínica.'); if (hits.size > 5000) hits.clear(); hits.set(key, [...l, t]); }; }
export function request(ctx, body) {
  if (body.site) return { ok: true }; // campo invisível: só robô preenche
  const name = text(body.name, 'Nome', { max: 120, required: true }), mobile = String(body.mobile ?? '').replace(/\D/g, ''); if (name.trim().split(/\s+/).length < 2) bad('Escreva nome e sobrenome'); if (!/^\d{10,11}$/.test(mobile)) bad('Celular com DDD, só números'); if (body.birthDate && (!isDate(body.birthDate) || body.birthDate > localDate(ctx.now()))) bad('Nascimento inválido'); if (body.consent !== true) bad('É preciso concordar com o uso dos dados para o agendamento');
  if (!slots(ctx, body.professionalId, body.date).includes(body.start)) conflict('SLOT_TAKEN', 'Este horário acabou de ser ocupado. Escolha outro.'); if (ctx.db.prepare("SELECT COUNT(*) n FROM booking_request WHERE mobile=? AND status='pending'").get(mobile).n >= 2) bad('Você já tem pedidos esperando resposta. A clínica vai entrar em contato.');
  const p = ctx.db.prepare('SELECT default_minutes m FROM professional WHERE id=?').get(body.professionalId); ctx.db.prepare('INSERT INTO booking_request(id,name,mobile,birth_date,professional_id,date,start_min,duration,created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(uid(), name, mobile, body.birthDate || null, body.professionalId, body.date, toMinutes(body.start), p.m, ctx.stamp()); return { ok: true };
}
const tail = v => String(v ?? '').replace(/\D/g, '').slice(-8);
export const pending = ctx => ctx.db.prepare("SELECT b.*,p.name AS pro FROM booking_request b JOIN professional p ON p.id=b.professional_id WHERE b.status='pending' ORDER BY b.date,b.start_min").all().map(b => ({ id: b.id, name: b.name, mobile: b.mobile, birthDate: b.birth_date, professionalId: b.professional_id, professionalName: b.pro, date: b.date, start: toTime(b.start_min), createdAt: b.created_at,
  matches: ctx.db.prepare("SELECT id,name,birth_date,mobile,phone FROM patient WHERE active=1 AND (search LIKE ? OR birth_date=?)").all(`%${tail(b.mobile)}%`, b.birth_date ?? '-').filter(p => [p.mobile, p.phone].some(x => tail(x) === tail(b.mobile)) || p.name.split(' ')[0].toLowerCase() === b.name.split(' ')[0].toLowerCase()).slice(0, 5).map(p => ({ id: p.id, name: p.name, birthDate: p.birth_date })) }));
export function decide(ctx, id, body) {
  const b = ctx.db.prepare("SELECT * FROM booking_request WHERE id=? AND status='pending'").get(id) ?? missing('Pedido não encontrado'); let appointmentId = null;
  if (body.accept) { const patientId = body.patientId || patients.save(ctx, null, { name: b.name, mobile: b.mobile, birthDate: b.birth_date ?? undefined, howFound: 'Site' }).id; appointmentId = agenda.create(ctx, { patientId, professionalId: b.professional_id, date: b.date, start: toTime(b.start_min), durationMin: b.duration, notes: 'Pedido pela internet', onConflict: body.overbook ? 'overbook' : undefined }).id; }
  ctx.db.prepare('UPDATE booking_request SET status=?,appointment_id=?,decided_by=?,decided_at=? WHERE id=?').run(body.accept ? 'accepted' : 'refused', appointmentId, ctx.user.id, ctx.stamp(), id); audit(ctx, body.accept ? 'BOOKING_ACCEPTED' : 'BOOKING_REFUSED', 'booking', id); return { appointmentId };
}
