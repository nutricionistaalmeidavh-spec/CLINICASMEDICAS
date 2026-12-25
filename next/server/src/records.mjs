/** Registro clínico: rascunho com salvamento automático, finalização, adendo, anexos e documentos. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canReadRecord } from '../../domain/access.mjs';
import { profession } from '../../domain/people.mjs';
import { cleanRecordData, fieldText, hasContent, template as findTemplate, templatesFor } from '../../domain/record-templates.mjs';
import { localDate } from '../../domain/time.mjs';
import { bad, conflict, forbidden, missing, rule, text } from './errors.mjs';
import { audit, checkRevision, uid } from './db.mjs';
import { emergencyOpen, isLinked, link, row as patientRow } from './patients.mjs';
import { readSettings } from './team.mjs';
import { syncAppointment } from './finance.mjs';

/** Decide a leitura de tudo o que um profissional produziu sobre um paciente. */
export function reader(ctx, patientId) {
  const linked = isLinked(ctx, patientId), emergency = Boolean(emergencyOpen(ctx, patientId)), shareRecords = readSettings(ctx.db).shareRecords;
  return x => canReadRecord({ viewerProfessionalId: ctx.user.professionalId, authorProfessionalId: x.professional_id, authorProfession: x.pr_profession, linked, shareRecords, emergency, restricted: x.restricted === 1 });
}
const REC = 'SELECT r.*,pr.name AS pr_name,pr.profession AS pr_profession,pr.council,pr.registry FROM record r JOIN professional pr ON pr.id=r.professional_id';
const raw = (ctx, id) => ctx.db.prepare(`${REC} WHERE r.id=?`).get(id) ?? missing('Registro não encontrado');
function view(ctx, r) {
  return { id: r.id, patientId: r.patient_id, professionalId: r.professional_id, professionalName: r.pr_name, appointmentId: r.appointment_id, template: r.template, templateVersion: r.template_version, occurredAt: r.occurred_at,
    data: ctx.vault.open(r.data_sealed, `record:${r.id}`), status: r.status, restricted: r.restricted === 1, finalizedAt: r.finalized_at, revision: r.revision, updatedAt: r.updated_at, mine: r.professional_id === ctx.user.professionalId,
    addenda: ctx.db.prepare('SELECT * FROM addendum WHERE record_id=? ORDER BY created_at,rowid').all(r.id).map(a => ({ id: a.id, author: a.author_name, createdAt: a.created_at, ...ctx.vault.open(a.body_sealed, `addendum:${a.id}`) })) };
}
/** Rascunho é só do autor: colega e acesso emergencial veem apenas o que foi finalizado. */
const visible = (ctx, r, can) => can(r) && (r.status === 'final' || r.professional_id === ctx.user.professionalId);
export function get(ctx, id) {
  const r = raw(ctx, id);
  if (!visible(ctx, r, reader(ctx, r.patient_id))) forbidden('Este registro é de outro profissional');
  if (r.professional_id !== ctx.user.professionalId) audit(ctx, 'RECORD_READ', 'record', id);
  return view(ctx, r);
}
const mine = (ctx, id) => { const r = raw(ctx, id); if (r.professional_id !== ctx.user.professionalId) forbidden('Só o autor pode mexer neste registro'); return r; };

export function open(ctx, body) {
  const { db } = ctx, me = ctx.user.professionalId, pro = db.prepare('SELECT * FROM professional WHERE id=?').get(me ?? '') ?? forbidden('Seu usuário não está ligado a um profissional');
  let patientId = body.patientId, occurred = ctx.stamp(), appointment = null;
  if (body.appointmentId) {
    appointment = db.prepare('SELECT * FROM appointment WHERE id=?').get(body.appointmentId) ?? missing('Atendimento não encontrado');
    if (appointment.professional_id !== me) forbidden('Este atendimento é de outro profissional');
    const old = db.prepare(`${REC} WHERE r.appointment_id=?`).get(appointment.id);
    if (old) return view(ctx, old);
    if (['cancelled', 'no_show'].includes(appointment.status)) bad('Este atendimento não aconteceu');
    if (appointment.date > localDate(ctx.now())) bad('Este atendimento ainda não aconteceu');
    patientId = appointment.patient_id;
    occurred = `${appointment.date} ${String(Math.floor(appointment.start_min / 60)).padStart(2, '0')}:${String(appointment.start_min % 60).padStart(2, '0')}:00`;
  }
  patientRow(ctx, patientId ?? '');
  const t = findTemplate(body.template ?? profession(pro.profession).template) ?? bad('Modelo de registro inválido'), id = uid(), at = ctx.stamp();
  db.prepare('INSERT INTO record(id,patient_id,professional_id,appointment_id,template,template_version,occurred_at,data_sealed,created_at,updated_at,restricted) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(id, patientId, me, appointment?.id ?? null, t.id, t.version, occurred, ctx.vault.seal({}, `record:${id}`), at, at, t.restricted ? 1 : 0);
  link(ctx, patientId, me);
  audit(ctx, 'RECORD_OPENED', 'record', id);
  return view(ctx, raw(ctx, id));
}
export function saveDraft(ctx, id, body) {
  const r = mine(ctx, id);
  if (r.status === 'final') conflict('RECORD_LOCKED', 'Registro finalizado não pode ser alterado. Use um adendo.');
  checkRevision(r, body.revision);
  let t = findTemplate(r.template);
  if (body.template && body.template !== r.template) {
    // Trocar de ficha só com o rascunho vazio: assim nenhum campo escrito some.
    const pro = ctx.db.prepare('SELECT profession FROM professional WHERE id=?').get(r.professional_id);
    t = templatesFor(pro.profession).find(x => x.id === body.template) ?? bad('Ficha inválida'); if (Object.keys(ctx.vault.open(r.data_sealed, `record:${id}`)).length) bad('Apague o que escreveu antes de trocar de ficha');
    ctx.db.prepare('UPDATE record SET template=?,template_version=?,restricted=? WHERE id=?').run(t.id, t.version, t.restricted ? 1 : 0, id);
  }
  const data = rule(() => cleanRecordData(t, body.data));
  ctx.db.prepare('UPDATE record SET data_sealed=?,updated_at=?,revision=revision+1 WHERE id=?').run(ctx.vault.seal(data, `record:${id}`), ctx.stamp(), id);
  return { id, revision: r.revision + 1, updatedAt: ctx.stamp() };
}
export function finalize(ctx, id, body) {
  const r = mine(ctx, id);
  if (r.status === 'final') conflict('RECORD_LOCKED', 'Este registro já foi finalizado');
  checkRevision(r, body.revision);
  const t = findTemplate(r.template), data = rule(() => cleanRecordData(t, body.data ?? ctx.vault.open(r.data_sealed, `record:${id}`)));
  if (!hasContent(t, data)) bad('O registro está vazio. Escreva o atendimento antes de finalizar.');
  const at = ctx.stamp();
  ctx.db.prepare("UPDATE record SET data_sealed=?,status='final',finalized_at=?,finalized_by=?,updated_at=?,revision=revision+1 WHERE id=?").run(ctx.vault.seal(data, `record:${id}`), at, ctx.user.id, at, id);
  if (r.appointment_id) {
    ctx.db.prepare("UPDATE appointment SET status='done',charge=CASE kind WHEN 'return' THEN 0 ELSE 1 END,finished_at=?,updated_at=?,revision=revision+1 WHERE id=? AND status='in_service'").run(at, at, r.appointment_id);
    syncAppointment(ctx, r.appointment_id);
  }
  audit(ctx, 'RECORD_FINALIZED', 'record', id);
  return view(ctx, raw(ctx, id));
}
export function addAddendum(ctx, id, body) {
  const r = mine(ctx, id);
  if (r.status !== 'final') bad('O adendo só vale para registro finalizado');
  const key = uid(), content = { reason: text(body.reason, 'Motivo', { max: 300, required: true }), text: text(body.text, 'Texto do adendo', { max: 20_000, required: true }) };
  ctx.db.prepare('INSERT INTO addendum VALUES (?,?,?,?,?,?)').run(key, id, r.professional_id, ctx.user.displayName, ctx.vault.seal(content, `addendum:${key}`), ctx.stamp());
  audit(ctx, 'RECORD_ADDENDUM', 'record', id, { addendumId: key });
  return view(ctx, r);
}
export function discardDraft(ctx, id) {
  const r = mine(ctx, id);
  if (r.status === 'final') conflict('RECORD_LOCKED', 'Registro finalizado não pode ser excluído.');
  ctx.db.prepare('DELETE FROM record WHERE id=?').run(id);
  audit(ctx, 'RECORD_DRAFT_DISCARDED', 'record', id, { patientId: r.patient_id });
}
export const drafts = ctx => ctx.user.professionalId ? ctx.db.prepare(`SELECT r.id,r.patient_id AS patientId,r.occurred_at AS occurredAt,r.updated_at AS updatedAt,COALESCE(NULLIF(p.social_name,''),p.name) AS patientName FROM record r JOIN patient p ON p.id=r.patient_id WHERE r.status='draft' AND r.professional_id=? ORDER BY r.occurred_at`).all(ctx.user.professionalId) : [];

/* ---------- Linha do tempo ---------- */
/** `brief`: só data, título e autor, para o apoio ao lado do registro. O conteúdo não sai do servidor, então não conta como leitura. */
export function timeline(ctx, patientId, { brief = false } = {}) {
  patientRow(ctx, patientId);
  const { db } = ctx, clinical = ['professional'].includes(ctx.user.role) || Boolean(emergencyOpen(ctx, patientId)), can = reader(ctx, patientId), items = [];
  for (const a of db.prepare('SELECT a.id,a.date,a.start_min,a.status,a.kind,a.professional_id,pr.name AS pr_name,pt.name AS proc FROM appointment a JOIN professional pr ON pr.id=a.professional_id LEFT JOIN procedure_type pt ON pt.id=a.procedure_id WHERE a.patient_id=?').all(patientId))
    if (ctx.user.role !== 'professional' || a.professional_id === ctx.user.professionalId)
      items.push({ type: 'appointment', id: a.id, at: `${a.date} ${String(Math.floor(a.start_min / 60)).padStart(2, '0')}:${String(a.start_min % 60).padStart(2, '0')}`, title: a.proc ?? (a.kind === 'return' ? 'Retorno' : 'Consulta'), status: a.status, professionalName: a.pr_name });
  let hidden = 0;
  if (clinical) {
    const rows = db.prepare(`${REC} WHERE r.patient_id=?`).all(patientId), others = [];
    for (const r of rows) {
      if (visible(ctx, r, can)) { if (brief) { items.push({ type: 'record', id: r.id, at: r.occurred_at, title: findTemplate(r.template)?.name ?? 'Registro', status: r.status, professionalName: r.pr_name }); continue; } const v = view(ctx, r); items.push({ type: 'record', id: r.id, at: r.occurred_at, title: findTemplate(r.template)?.name ?? 'Registro', status: r.status, professionalName: r.pr_name, record: v }); if (!v.mine) others.push(r.id); } else hidden += r.status === 'final' ? 1 : 0;
    }
    if (others.length) audit(ctx, 'RECORDS_READ', 'patient', patientId, { records: others.length, emergency: Boolean(emergencyOpen(ctx, patientId)) });
    for (const d of db.prepare('SELECT d.id,d.title,d.issued_at,d.professional_id,pr.name AS pr_name,pr.profession AS pr_profession FROM document d JOIN professional pr ON pr.id=d.professional_id WHERE d.patient_id=?').all(patientId))
      if (can(d)) items.push({ type: 'document', id: d.id, at: d.issued_at, title: d.title, professionalName: d.pr_name, mine: d.professional_id === ctx.user.professionalId }); else hidden += 1;
    for (const f of db.prepare('SELECT f.*,pr.name AS pr_name,pr.profession AS pr_profession FROM attachment f JOIN professional pr ON pr.id=f.professional_id WHERE f.patient_id=? AND f.hidden_at IS NULL').all(patientId))
      if (can(f)) items.push({ type: 'attachment', id: f.id, at: f.created_at, title: ctx.vault.open(f.name_sealed, `attachment:${f.id}`), category: f.category, size: f.size, mime: f.mime, professionalName: f.pr_name, mine: f.professional_id === ctx.user.professionalId }); else hidden += 1;
  }
  items.sort((a, b) => b.at.localeCompare(a.at));
  return { items, hidden };
}

/* ---------- Anexos ---------- */
export const MAX_FILE = 25 * 1024 * 1024;
const TYPES = { pdf: ['application/pdf', b => b.subarray(0, 5).toString() === '%PDF-'], png: ['image/png', b => b.readUInt32BE(0) === 0x89504e47], jpg: ['image/jpeg', b => b[0] === 0xff && b[1] === 0xd8], jpeg: ['image/jpeg', b => b[0] === 0xff && b[1] === 0xd8],
  webp: ['image/webp', b => b.subarray(8, 12).toString() === 'WEBP'], gif: ['image/gif', b => b.subarray(0, 3).toString() === 'GIF'], txt: ['text/plain', () => true], csv: ['text/csv', () => true],
  doc: ['application/msword', b => b.readUInt32BE(0) === 0xd0cf11e0], xls: ['application/vnd.ms-excel', b => b.readUInt32BE(0) === 0xd0cf11e0],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', b => b.subarray(0, 2).toString() === 'PK'], xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', b => b.subarray(0, 2).toString() === 'PK'] };
export const CATEGORIES = ['Exame', 'Imagem', 'Laudo', 'Receita', 'Termo assinado', 'Documento assinado', 'Outros'];
/** O arquivo cifrado vai para o disco antes; se a gravação no banco falhar, sobra um arquivo sem uso, nunca um registro sem arquivo. */
export function storeFile(ctx, { patientId, professionalId, name, category, buffer, createdAt = ctx.stamp(), legacyKey = null, strict = true }) {
  const ext = path.extname(name).slice(1).toLowerCase(), type = TYPES[ext];
  if (!type) bad('Tipo de arquivo não aceito. Use PDF, imagem, texto, Word ou Excel.');
  if (!buffer.length || buffer.length > MAX_FILE) bad('O arquivo precisa ter até 25 MB');
  if (strict && (buffer.length < 12 && !['txt', 'csv'].includes(ext) || !type[1](buffer))) bad('O conteúdo do arquivo não combina com o tipo dele');
  const id = uid();
  fs.mkdirSync(ctx.filesDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(ctx.filesDir, id), ctx.vault.encrypt(buffer, `file:${id}`), { mode: 0o600 });
  ctx.db.prepare('INSERT INTO attachment(id,legacy_key,patient_id,professional_id,category,name_sealed,mime,size,sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(id, legacyKey, patientId, professionalId, CATEGORIES.includes(category) ? category : 'Outros', ctx.vault.seal(path.basename(name).slice(0, 200), `attachment:${id}`), type[0], buffer.length, crypto.createHash('sha256').update(buffer).digest('hex'), createdAt);
  return id;
}
export function attach(ctx, patientId, input) {
  patientRow(ctx, patientId);
  if (!ctx.user.professionalId) forbidden();
  const id = storeFile(ctx, { ...input, patientId, professionalId: ctx.user.professionalId });
  link(ctx, patientId, ctx.user.professionalId);
  audit(ctx, 'ATTACHMENT_ADDED', 'attachment', id, { size: input.buffer.length });
  return { id };
}
const fileRow = (ctx, id) => ctx.db.prepare('SELECT f.*,pr.profession AS pr_profession FROM attachment f JOIN professional pr ON pr.id=f.professional_id WHERE f.id=?').get(id) ?? missing('Arquivo não encontrado');
export function readFile(ctx, id) {
  const f = fileRow(ctx, id);
  if (f.hidden_at || !reader(ctx, f.patient_id)(f)) forbidden('Este arquivo é de outro profissional');
  if (f.professional_id !== ctx.user.professionalId) audit(ctx, 'ATTACHMENT_READ', 'attachment', id);
  const buffer = ctx.vault.decrypt(fs.readFileSync(path.join(ctx.filesDir, id)), `file:${id}`);
  return { buffer, mime: f.mime, name: ctx.vault.open(f.name_sealed, `attachment:${id}`) };
}
/** Prontuário tem guarda obrigatória: o anexo some da tela, mas o arquivo e o motivo ficam. */
export function hideFile(ctx, id, body) {
  const f = fileRow(ctx, id);
  if (f.professional_id !== ctx.user.professionalId) forbidden('Só quem anexou pode retirar o arquivo');
  ctx.db.prepare('UPDATE attachment SET hidden_at=?,hidden_reason=? WHERE id=? AND hidden_at IS NULL').run(ctx.stamp(), text(body.reason, 'Motivo', { max: 300, required: true }), id);
  audit(ctx, 'ATTACHMENT_HIDDEN', 'attachment', id);
}

/* ---------- Documentos ---------- */
const brDate = d => d.slice(0, 10).split('-').reverse().join('/');
const cpfMask = v => /^\d{11}$/.test(v) ? v.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : v;
export function fillTemplate(ctx, body, { patientId, professionalId }) {
  const p = patientRow(ctx, patientId), pr = ctx.db.prepare('SELECT * FROM professional WHERE id=?').get(professionalId), s = readSettings(ctx.db);
  const values = { paciente_nome: p.name, paciente_cpf: cpfMask(p.cpf), paciente_nascimento: p.birth_date ? brDate(p.birth_date) : '', paciente_endereco: [p.street, p.number, p.district, p.city, p.state].filter(Boolean).join(', '), responsavel_nome: p.guardian_name, data: brDate(localDate(ctx.now())),
    profissional_nome: pr?.name ?? '', profissional_crm: [pr?.council, pr?.registry].filter(Boolean).join(' '), profissional_registro: [pr?.council, pr?.registry].filter(Boolean).join(' '), nome_clinica: s.clinicName, endereco_clinica: s.address, telefone_clinica: s.phone, cidade_clinica: s.city, cnpj_clinica: s.cnpj };
  return body.replace(/\{(\w+)\}/g, (all, k) => k in values ? values[k] : all);
}
export function previewDocument(ctx, body) {
  const t = ctx.db.prepare('SELECT * FROM document_template WHERE id=? AND active=1').get(body.templateId ?? '') ?? missing('Modelo não encontrado');
  return { title: t.name, body: fillTemplate(ctx, t.body, { patientId: body.patientId ?? '', professionalId: ctx.user.professionalId }) };
}
export function issueDocument(ctx, body) {
  patientRow(ctx, body.patientId ?? '');
  if (!ctx.user.professionalId) forbidden();
  const id = uid(), title = text(body.title, 'Título', { max: 160, required: true }), content = text(body.body, 'Texto', { max: 40_000, required: true });
  if (/\{\w+\}/.test(content)) bad('Ainda há um campo entre chaves para preencher no texto');
  ctx.db.prepare('INSERT INTO document(id,patient_id,professional_id,title,body_sealed,issued_at) VALUES (?,?,?,?,?,?)').run(id, body.patientId, ctx.user.professionalId, title, ctx.vault.seal(content, `document:${id}`), ctx.stamp());
  link(ctx, body.patientId, ctx.user.professionalId);
  audit(ctx, 'DOCUMENT_ISSUED', 'document', id);
  return { id, title };
}
export function documentContent(ctx, id) {
  const d = ctx.db.prepare('SELECT d.*,pr.name AS pr_name,pr.council,pr.registry,pr.profession AS pr_profession FROM document d JOIN professional pr ON pr.id=d.professional_id WHERE d.id=?').get(id) ?? missing('Documento não encontrado');
  if (!reader(ctx, d.patient_id)(d)) forbidden('Este documento é de outro profissional');
  return { title: d.title, body: ctx.vault.open(d.body_sealed, `document:${id}`), issuedAt: d.issued_at, signer: d.pr_name, registry: [d.council, d.registry].filter(Boolean).join(' ') };
}
export function recordContent(ctx, id) {
  const r = get(ctx, id), t = findTemplate(r.template), p = patientRow(ctx, r.patientId), pr = ctx.db.prepare('SELECT council,registry FROM professional WHERE id=?').get(r.professionalId);
  if (r.status !== 'final') bad('Finalize o registro antes de gerar o PDF');
  const parts = [`Paciente: ${p.name}${p.cpf ? `   CPF: ${cpfMask(p.cpf)}` : ''}`, `Atendimento em ${brDate(r.occurredAt)} às ${r.occurredAt.slice(11, 16)}`, ''];
  for (const f of t.fields) if (r.data[f.id] !== undefined) parts.push(['text', 'grid', 'bodymap'].includes(f.type) ? `${f.label}\n${fieldText(f, r.data[f.id])}\n` : `${f.label}: ${fieldText(f, r.data[f.id])}`);
  for (const a of r.addenda) parts.push('', `Adendo de ${brDate(a.createdAt)} às ${a.createdAt.slice(11, 16)}, por ${a.author}\nMotivo: ${a.reason}\n${a.text}`);
  return { title: t.name, body: parts.join('\n'), issuedAt: r.finalizedAt, signer: r.professionalName, registry: [pr.council, pr.registry].filter(Boolean).join(' ') };
}
