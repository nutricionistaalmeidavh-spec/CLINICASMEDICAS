/** Exames, odontograma, tarefas e curvas de acompanhamento. Mesma regra de leitura do registro. */
import { odontology } from '../../domain/legacy-rules.mjs';
import { TRENDS, trendValues } from '../../domain/record-templates.mjs';
import { isDate, localDate } from '../../domain/time.mjs';
import { bad, forbidden, missing, rule, text } from './errors.mjs';
import { audit, checkRevision, uid } from './db.mjs';
import { link, row as patientRow } from './patients.mjs';
import { reader } from './records.mjs';

const me = ctx => ctx.user.professionalId ?? forbidden('Seu usuário não está ligado a um profissional');
const AUTHOR = 'pr.name AS pr_name,pr.profession AS pr_profession';
const value = (v, label) => { if (v === undefined || v === null || v === '') return null; const n = Number(String(v).replace(',', '.')); if (!Number.isFinite(n)) bad(`${label}: use só número`); return n; };
export const level = r => r.value === null ? null : r.min !== null && r.value < r.min ? 'low' : r.max !== null && r.value > r.max ? 'high' : r.min === null && r.max === null ? null : 'normal';
const examView = (ctx, e) => { const d = ctx.vault.open(e.data_sealed, `exam:${e.id}`); return { id: e.id, patientId: e.patient_id, collectedOn: e.collected_on, professionalName: e.pr_name, mine: e.professional_id === ctx.user.professionalId, reviewedAt: e.reviewed_at, revision: e.revision, ...d, results: d.results.map(r => ({ ...r, level: level(r) })) }; };
/** Ler o que um colega produziu fica na auditoria, como no registro. */
const seen = (ctx, patientId, rows, what) => { if (rows.some(r => r.professional_id !== ctx.user.professionalId)) audit(ctx, 'RECORDS_READ', 'patient', patientId, { what }); return rows; };
export function exams(ctx, patientId) { patientRow(ctx, patientId); const can = reader(ctx, patientId); return seen(ctx, patientId, ctx.db.prepare(`SELECT e.*,${AUTHOR} FROM exam e JOIN professional pr ON pr.id=e.professional_id WHERE e.patient_id=? ORDER BY e.collected_on DESC,e.created_at DESC`).all(patientId).filter(can), 'exames').map(e => examView(ctx, e)); }
export function saveExam(ctx, patientId, body) {
  patientRow(ctx, patientId); if (!isDate(body.collectedOn) || body.collectedOn > localDate(ctx.now())) bad('Data da coleta inválida'); if (!Array.isArray(body.results) || !body.results.length || body.results.length > 120) bad('Coloque pelo menos um resultado');
  const results = body.results.map(r => { const min = value(r.min, 'Referência mínima'), max = value(r.max, 'Referência máxima'), v = value(r.value, r.marker || 'Resultado'); if (min !== null && max !== null && min > max) bad(`${r.marker}: a referência mínima passa da máxima`); const t = text(r.text, 'Resultado em texto', { max: 300 }); if (v === null && !t) bad(`${r.marker || 'Marcador'}: falta o resultado`); return { marker: text(r.marker, 'Marcador', { max: 80, required: true }), value: v, text: t, unit: text(r.unit, 'Unidade', { max: 20 }), min, max }; });
  const id = uid(); ctx.db.prepare('INSERT INTO exam(id,patient_id,professional_id,collected_on,data_sealed,reviewed_at,created_at) VALUES (?,?,?,?,?,?,?)').run(id, patientId, me(ctx), body.collectedOn, ctx.vault.seal({ lab: text(body.lab, 'Laboratório', { max: 120 }), notes: text(body.notes, 'Observação', { max: 2000 }), results }, `exam:${id}`), body.reviewed ? ctx.stamp() : null, ctx.stamp());
  link(ctx, patientId, me(ctx)); audit(ctx, 'EXAM_ADDED', 'exam', id, { results: results.length }); return { id };
}
export function reviewExam(ctx, id, body) { const e = ctx.db.prepare('SELECT * FROM exam WHERE id=?').get(id) ?? missing('Exame não encontrado'); if (e.professional_id !== me(ctx)) forbidden('Só quem lançou o exame marca como revisado'); checkRevision(e, body.revision); ctx.db.prepare('UPDATE exam SET reviewed_at=?,revision=revision+1 WHERE id=?').run(ctx.stamp(), id); audit(ctx, 'EXAM_REVIEWED', 'exam', id); }

export function trends(ctx, patientId) {
  patientRow(ctx, patientId); const can = reader(ctx, patientId), out = {}, add = (label, date, v) => (out[label] ??= []).push({ date, value: v });
  for (const r of seen(ctx, patientId, ctx.db.prepare(`SELECT r.*,${AUTHOR} FROM record r JOIN professional pr ON pr.id=r.professional_id WHERE r.patient_id=? AND r.status='final' AND r.restricted=0 ORDER BY r.occurred_at`).all(patientId).filter(can), 'medidas')) for (const [k, v] of Object.entries(trendValues(ctx.vault.open(r.data_sealed, `record:${r.id}`)))) add(TRENDS[k], r.occurred_at.slice(0, 10), v);
  for (const e of exams(ctx, patientId).reverse()) for (const r of e.results) if (r.value !== null) add(r.marker + (r.unit ? ` (${r.unit})` : ''), e.collectedOn, r.value);
  return Object.entries(out).filter(([, l]) => l.length > 1).map(([label, points]) => ({ label, points }));
}

/* ---------- Odontograma ---------- */
const TOOTH = /^([1-8][1-8])(?:-SN([1-9]))?$/;
export function marks(ctx, patientId) { patientRow(ctx, patientId); const can = reader(ctx, patientId); return seen(ctx, patientId, ctx.db.prepare(`SELECT m.*,${AUTHOR} FROM dental_mark m JOIN professional pr ON pr.id=m.professional_id WHERE m.patient_id=? ORDER BY m.created_at`).all(patientId).filter(can), 'odontograma').map(m => ({ id: m.id, ...ctx.vault.open(m.data_sealed, `dental:${m.id}`), professionalName: m.pr_name, mine: m.professional_id === ctx.user.professionalId, createdAt: m.created_at, resolvedAt: m.resolved_at, resolvedReason: m.resolved_reason })); }
export function addMark(ctx, patientId, body) {
  patientRow(ctx, patientId); const t = TOOTH.exec(String(body.tooth ?? '')); if (!t || !odontology.isValidFdiTooth(t[1])) bad('Dente inválido'); if (!odontology.CONDITION_TYPES.includes(body.condition)) bad('Condição inválida');
  const surfaces = (body.surfaces ?? []).map(s => rule(() => odontology.normalizeSurface(s))), id = uid();
  ctx.db.prepare('INSERT INTO dental_mark(id,patient_id,professional_id,data_sealed,created_at) VALUES (?,?,?,?,?)').run(id, patientId, me(ctx), ctx.vault.seal({ tooth: t[0], condition: body.condition, surfaces, note: text(body.note, 'Observação', { max: 500 }) }, `dental:${id}`), ctx.stamp()); link(ctx, patientId, me(ctx)); audit(ctx, 'DENTAL_MARKED', 'dental_mark', id); return { id };
}
export function resolveMark(ctx, id, body) { const m = ctx.db.prepare('SELECT * FROM dental_mark WHERE id=?').get(id) ?? missing('Marcação não encontrada'); if (m.professional_id !== me(ctx)) forbidden('Só quem marcou pode encerrar'); if (m.resolved_at) bad('Esta marcação já foi encerrada'); ctx.db.prepare('UPDATE dental_mark SET resolved_at=?,resolved_reason=? WHERE id=?').run(ctx.stamp(), text(body.reason, 'Motivo', { max: 200, required: true }), id); audit(ctx, 'DENTAL_RESOLVED', 'dental_mark', id); }

/* ---------- Tarefas clínicas ---------- */
export const tasks = ctx => ctx.db.prepare(`SELECT t.*,COALESCE(NULLIF(p.social_name,''),p.name) AS patient FROM task t JOIN patient p ON p.id=t.patient_id WHERE t.professional_id=? AND t.done_at IS NULL ORDER BY t.due_on IS NULL,t.due_on LIMIT 200`).all(me(ctx)).map(t => ({ id: t.id, patientId: t.patient_id, patientName: t.patient, title: ctx.vault.open(t.title_sealed, `task:${t.id}`), dueOn: t.due_on, late: Boolean(t.due_on && t.due_on < localDate(ctx.now())) }));
export function addTask(ctx, body) { patientRow(ctx, body.patientId ?? ''); if (body.dueOn && !isDate(body.dueOn)) bad('Data inválida'); const id = uid(); ctx.db.prepare('INSERT INTO task(id,patient_id,professional_id,title_sealed,due_on,created_at) VALUES (?,?,?,?,?,?)').run(id, body.patientId, me(ctx), ctx.vault.seal(text(body.title, 'Tarefa', { max: 200, required: true }), `task:${id}`), body.dueOn || null, ctx.stamp()); return { id }; }
export function doneTask(ctx, id) { if (!ctx.db.prepare('UPDATE task SET done_at=? WHERE id=? AND professional_id=? AND done_at IS NULL').run(ctx.stamp(), id, me(ctx)).changes) missing('Tarefa não encontrada'); }
