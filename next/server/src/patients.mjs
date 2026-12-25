/** Cadastro de pacientes. A parte clínica (alergias, comorbidades, remédios) é cifrada e só vai para quem atende. */
import { digits, normalize, searchText, validCpf } from '../../domain/people.mjs';
import { ageOn, brToIso, isDate, localDate } from '../../domain/time.mjs';
import { importModel, parseXlsx } from '../../domain/legacy-rules.mjs';
import { bad, conflict, forbidden, missing, oneOf, text } from './errors.mjs';
import { audit, checkRevision, uid } from './db.mjs';

const FIELDS = [['socialName', 'social_name', 'Nome social', 160], ['sex', 'sex', 'Sexo', 20], ['mobile', 'mobile', 'Celular', 30], ['phone', 'phone', 'Telefone', 30], ['email', 'email', 'E-mail', 160],
  ['zip', 'zip', 'CEP', 12], ['street', 'street', 'Rua', 160], ['number', 'number', 'Número', 20], ['district', 'district', 'Bairro', 100], ['city', 'city', 'Cidade', 100], ['state', 'state', 'UF', 2],
  ['howFound', 'how_found', 'Como conheceu', 100], ['notes', 'notes', 'Observações', 2000], ['guardianName', 'guardian_name', 'Nome do responsável', 160], ['guardianRelation', 'guardian_relation', 'Parentesco', 60],
  ['guardianPhone', 'guardian_phone', 'Telefone do responsável', 30], ['payerName', 'payer_name', 'Nome de quem paga', 160]];
const CLINICAL = [['allergies', 'Alergias'], ['conditions', 'Condições de saúde'], ['medications', 'Medicamentos em uso'], ['bloodType', 'Tipo sanguíneo']];

export const isLinked = (ctx, patientId) => Boolean(ctx.user.professionalId && ctx.db.prepare('SELECT 1 FROM patient_professional WHERE patient_id=? AND professional_id=?').get(patientId, ctx.user.professionalId));
export const link = (ctx, patientId, professionalId) => ctx.db.prepare('INSERT OR IGNORE INTO patient_professional VALUES (?,?,?)').run(patientId, professionalId, ctx.stamp());
export const emergencyOpen = (ctx, patientId) => ctx.db.prepare('SELECT id,expires_at FROM emergency_access WHERE operator_id=? AND patient_id=? AND expires_at>? ORDER BY expires_at DESC').get(ctx.user.id, patientId, ctx.now().toISOString()) ?? null;
export const canSeeClinical = (ctx, patientId) => isLinked(ctx, patientId) || Boolean(emergencyOpen(ctx, patientId));
export const row = (ctx, id) => ctx.db.prepare('SELECT * FROM patient WHERE id=?').get(id) ?? missing('Paciente não encontrado');

const summary = (r, today) => ({ id: r.id, name: r.social_name || r.name, legalName: r.name, birthDate: r.birth_date, age: ageOn(r.birth_date, today), cpf: r.cpf, mobile: r.mobile, phone: r.phone, active: r.active === 1 });
export function view(ctx, r) {
  const out = { ...summary(r, localDate(ctx.now())), name: r.name, socialName: r.social_name, payerKind: r.payer_kind, payerCpf: r.payer_cpf, guardianCpf: r.guardian_cpf, waOptIn: Boolean(r.wa_opt_in), revision: r.revision, createdAt: r.created_at, linked: isLinked(ctx, r.id) };
  for (const [k, col] of FIELDS) out[k] = r[col];
  const minor = out.age !== null && out.age < 18;
  out.pending = [...(minor && !r.guardian_name ? ['Falta o responsável legal'] : []), ...(!payerCpf(r) ? ['Falta o CPF de quem paga (Receita Saúde)'] : []), ...(!r.cpf ? ['Falta o CPF do paciente'] : [])];
  const emergency = emergencyOpen(ctx, r.id);
  if (out.linked || emergency) out.clinical = { allergies: '', conditions: '', medications: '', bloodType: '', ...ctx.vault.open(r.clinical_sealed, `patient:${r.id}`) };
  if (emergency) out.emergencyUntil = emergency.expires_at;
  return out;
}
export const payerCpf = r => r.payer_kind === 'self' ? r.cpf : r.payer_kind === 'guardian' ? r.guardian_cpf : r.payer_cpf;

export function list(ctx, { q = '', limit = 30, offset = 0, inactive = false }) {
  const terms = normalize(q).split(' ').filter(Boolean).slice(0, 6), num = digits(q);
  const where = ['active=?'], args = [inactive ? 0 : 1];
  if (num.length >= 3 && /^[\d.\-()\s+]+$/.test(q)) { where.push("search LIKE ? ESCAPE '\\'"); args.push(`%${num}%`); }
  else for (const t of terms) { where.push("search LIKE ? ESCAPE '\\'"); args.push(`%${t.replace(/[\\%_]/g, '\\$&')}%`); }
  const sql = `FROM patient WHERE ${where.join(' AND ')}`, today = localDate(ctx.now());
  return { total: ctx.db.prepare(`SELECT COUNT(*) n ${sql}`).get(...args).n, items: ctx.db.prepare(`SELECT * ${sql} ORDER BY name COLLATE NOCASE LIMIT ? OFFSET ?`).all(...args, limit, offset).map(r => summary(r, today)) };
}

function cpfField(value, label, old) {
  const v = digits(value);
  // Cadastro antigo com CPF errado continua salvando, desde que ninguém mexa no CPF.
  if (v && v !== old && !validCpf(v)) bad(`${label}: confira os números`);
  return v;
}
export function save(ctx, id, body, { importing = false } = {}) {
  const { db } = ctx, old = id ? row(ctx, id) : null;
  if (old) checkRevision(old, body.revision);
  const v = { name: text(body.name, 'Nome', { max: 160, required: true }) };
  for (const [k, col, label, max] of FIELDS) v[col] = body[k] === undefined && old ? old[col] : text(body[k], label, { max });
  v.state = v.state.toUpperCase();
  v.birth_date = body.birthDate === undefined && old ? old.birth_date : body.birthDate || null;
  const today = localDate(ctx.now());
  if (v.birth_date && (!isDate(v.birth_date) || v.birth_date > today || v.birth_date < '1900-01-01')) bad('Data de nascimento inválida');
  v.cpf = cpfField(body.cpf ?? old?.cpf, 'CPF do paciente', old?.cpf);
  v.guardian_cpf = cpfField(body.guardianCpf ?? old?.guardian_cpf, 'CPF do responsável', old?.guardian_cpf);
  v.payer_cpf = cpfField(body.payerCpf ?? old?.payer_cpf, 'CPF de quem paga', old?.payer_cpf);
  v.payer_kind = oneOf(body.payerKind ?? old?.payer_kind ?? 'self', ['self', 'guardian', 'other'], 'Quem paga');
  const age = ageOn(v.birth_date, today);
  if (!importing && age !== null && age < 18 && !v.guardian_name) bad('Paciente menor de idade precisa de responsável legal');
  if (v.payer_kind === 'guardian' && !v.guardian_name) bad('Cadastre o responsável antes de marcá-lo como pagador');
  if (v.payer_kind === 'other' && !v.payer_name) bad('Informe o nome de quem paga');
  if (v.cpf && v.cpf !== old?.cpf) {
    const twin = db.prepare('SELECT id,name FROM patient WHERE cpf=? AND id<>?').get(v.cpf, id ?? '');
    if (twin) conflict('CPF_EXISTS', `Este CPF já está no cadastro de ${twin.name}`, { id: twin.id });
  }
  if (typeof body.waOptIn === 'boolean' && body.waOptIn !== Boolean(old?.wa_opt_in)) v.wa_opt_in = body.waOptIn ? ctx.stamp() : null;
  if (typeof body.active === 'boolean') v.active = body.active ? 1 : 0;
  const key = id ?? uid();
  if (body.clinical !== undefined) {
    const allowed = old ? isLinked(ctx, key) : ctx.user.role === 'professional';
    if (!allowed) forbidden('Dados de saúde só podem ser editados por quem atende o paciente');
    v.clinical_sealed = ctx.vault.seal(Object.fromEntries(CLINICAL.map(([k, label]) => [k, text(body.clinical[k], label, { max: 2000 })])), `patient:${key}`);
  }
  v.search = searchText({ name: v.name, socialName: v.social_name, cpf: v.cpf, mobile: v.mobile, phone: v.phone });
  v.updated_at = ctx.stamp();
  const keys = Object.keys(v);
  if (old) db.prepare(`UPDATE patient SET ${keys.map(k => `${k}=?`).join(',')},revision=revision+1 WHERE id=?`).run(...Object.values(v), key);
  else db.prepare(`INSERT INTO patient(id,created_at,${keys.join(',')}) VALUES (?,?,${keys.map(() => '?').join(',')})`).run(key, ctx.stamp(), ...Object.values(v));
  if (!old && ctx.user.professionalId) link(ctx, key, ctx.user.professionalId);
  if (!importing) audit(ctx, old ? 'PATIENT_UPDATED' : 'PATIENT_CREATED', 'patient', key, old ? { fields: keys.filter(k => !['search', 'updated_at'].includes(k) && v[k] !== old[k]) } : {});
  return view(ctx, row(ctx, key));
}

/* ---------- Importação ---------- */
function readRows({ fileName, contentBase64 }) {
  if (typeof fileName !== 'string' || typeof contentBase64 !== 'string') bad('Arquivo inválido');
  const buf = Buffer.from(contentBase64, 'base64');
  if (/\.xlsx$/i.test(fileName)) { try { return parseXlsx(buf, 5001); } catch { bad('Não foi possível ler a planilha. Salve de novo como .xlsx ou .csv.'); } }
  if (!/\.csv$/i.test(fileName)) bad('Use um arquivo .csv ou .xlsx');
  let csv = buf.toString('utf8');
  if (csv.includes('\uFFFD')) csv = buf.toString('latin1'); // Excel brasileiro costuma salvar em ANSI
  return importModel.parseCsv(csv);
}
export function previewImport(ctx, body) {
  const rows = readRows(body);
  if (!rows.length) bad('O arquivo não tem linhas de pacientes');
  if (rows.length > 5000) bad('Importe até 5.000 pacientes por vez');
  const seen = new Set(), out = [];
  rows.forEach((raw, i) => {
    const m = importModel.mapPatientRow(raw), errors = [], cpf = digits(m.cpf);
    const p = { name: String(m.nome ?? '').trim(), birthDate: m.data_nascimento ? brToIso(m.data_nascimento) : null, cpf, mobile: String(m.celular ?? ''), phone: String(m.telefone ?? ''), email: String(m.email ?? ''), sex: String(m.sexo ?? ''), city: String(m.cidade ?? ''), state: String(m.uf ?? ''), notes: String(m.observacoes ?? '') };
    if (!p.name) errors.push('Sem nome');
    if (m.data_nascimento && !p.birthDate) errors.push('Data de nascimento inválida');
    if (cpf && !validCpf(cpf)) errors.push('CPF inválido');
    const key = cpf || `${normalize(p.name)}|${p.birthDate ?? ''}|${digits(p.mobile)}`;
    const twin = cpf ? ctx.db.prepare('SELECT 1 FROM patient WHERE cpf=?').get(cpf) : ctx.db.prepare('SELECT 1 FROM patient WHERE search LIKE ? AND birth_date IS ?').get(`${normalize(p.name)}%`, p.birthDate);
    const status = errors.length ? 'error' : twin || seen.has(key) ? 'duplicate' : 'ok';
    seen.add(key);
    out.push({ line: i + 2, status, errors, patient: p });
  });
  const count = s => out.filter(x => x.status === s).length;
  if (!out.some(x => x.patient.name)) bad('Não achei a coluna com o nome. O cabeçalho precisa ter "Nome".');
  return { total: out.length, ok: count('ok'), duplicates: count('duplicate'), errors: count('error'), rows: out };
}
export function runImport(ctx, body) {
  const p = previewImport(ctx, body);
  for (const r of p.rows) if (r.status === 'ok') save(ctx, null, r.patient, { importing: true });
  audit(ctx, 'PATIENTS_IMPORTED', 'patient', null, { inserted: p.ok, duplicates: p.duplicates, errors: p.errors });
  return { inserted: p.ok, duplicates: p.duplicates, errors: p.errors };
}

/* ---------- Consentimentos ---------- */
const consentView = c => ({ id: c.id, kind: c.kind, body: c.body, grantedBy: c.granted_by, grantedAt: c.granted_at, revokedAt: c.revoked_at, revokedReason: c.revoked_reason });
export const consents = (ctx, patientId) => ctx.db.prepare('SELECT * FROM consent WHERE patient_id=? ORDER BY granted_at DESC').all(patientId).map(consentView);
export function addConsent(ctx, patientId, body) {
  row(ctx, patientId); const id = uid();
  ctx.db.prepare('INSERT INTO consent(id,patient_id,kind,body,granted_by,granted_at,created_by) VALUES (?,?,?,?,?,?,?)').run(id, patientId, text(body.kind, 'Tipo', { max: 80, required: true }), text(body.body, 'Texto', { max: 10_000, required: true }), text(body.grantedBy, 'Quem autorizou', { max: 160, required: true }), ctx.stamp(), ctx.user.id);
  audit(ctx, 'CONSENT_GRANTED', 'patient', patientId, { consentId: id });
  return consentView(ctx.db.prepare('SELECT * FROM consent WHERE id=?').get(id));
}
export function revokeConsent(ctx, id, body) {
  const c = ctx.db.prepare('SELECT * FROM consent WHERE id=?').get(id) ?? missing('Consentimento não encontrado');
  if (c.revoked_at) bad('Este consentimento já foi revogado');
  ctx.db.prepare('UPDATE consent SET revoked_at=?,revoked_reason=? WHERE id=?').run(ctx.stamp(), text(body.reason, 'Motivo', { max: 300, required: true }), id);
  audit(ctx, 'CONSENT_REVOKED', 'patient', c.patient_id, { consentId: id });
  return consentView(ctx.db.prepare('SELECT * FROM consent WHERE id=?').get(id));
}

/* ---------- Acesso emergencial ---------- */
export function openEmergency(ctx, patientId, body) {
  row(ctx, patientId);
  const reason = text(body.reason, 'Motivo', { max: 500, required: true });
  if (reason.length < 10) bad('Explique o motivo do acesso com pelo menos 10 letras');
  const id = uid(), expires = new Date(ctx.now().getTime() + 3600_000).toISOString();
  ctx.db.prepare('INSERT INTO emergency_access VALUES (?,?,?,?,?,?)').run(id, ctx.user.id, patientId, reason, ctx.stamp(), expires);
  const owners = ctx.db.prepare('SELECT professional_id p FROM patient_professional WHERE patient_id=? UNION SELECT professional_id FROM record WHERE patient_id=?').all(patientId, patientId);
  for (const o of owners) ctx.db.prepare('INSERT INTO emergency_notice(access_id,professional_id) VALUES (?,?)').run(id, o.p);
  audit(ctx, 'EMERGENCY_OPENED', 'patient', patientId, { accessId: id });
  return { expiresAt: expires };
}
export const notices = ctx => ctx.user.professionalId ? ctx.db.prepare(`SELECT e.id,e.reason,e.created_at AS createdAt,o.display_name AS operator,p.id AS patientId,COALESCE(NULLIF(p.social_name,''),p.name) AS patientName
  FROM emergency_notice n JOIN emergency_access e ON e.id=n.access_id JOIN operator_account o ON o.id=e.operator_id JOIN patient p ON p.id=e.patient_id WHERE n.professional_id=? AND n.seen_at IS NULL ORDER BY e.created_at DESC`).all(ctx.user.professionalId) : [];
export function seeNotice(ctx, id) { ctx.db.prepare('UPDATE emergency_notice SET seen_at=? WHERE access_id=? AND professional_id=?').run(ctx.stamp(), id, ctx.user.professionalId ?? ''); }
