/** Dinheiro da clínica: cobrança, pagamento, pacote, orçamento, caixa, despesa, repasse e Receita Saúde. */
import { EXPENSE_CATEGORIES, METHODS, installments, pixCode, rsFile, rsProblems, share } from '../../domain/money.mjs';
import { profession } from '../../domain/people.mjs';
import { addDays, addMonths, isDate, localDate } from '../../domain/time.mjs';
import { bad, conflict, forbidden, int, missing, oneOf, rule, text } from './errors.mjs';
import { audit, checkRevision, uid } from './db.mjs';
import { payerCpf, row as patientRow } from './patients.mjs';
import { readSettings } from './team.mjs';

const today = ctx => localDate(ctx.now());
const PAID = '(SELECT COALESCE(SUM(p.amount_cents),0) FROM payment p WHERE p.charge_id=c.id AND p.reversed_at IS NULL)';
const CHARGE = `SELECT c.*,${PAID} AS paid,COALESCE(NULLIF(pt.social_name,''),pt.name) AS patient_name,pt.mobile,pt.phone,pr.name AS pr_name,a.status AS a_status,a.start_min,a.date AS a_date FROM charge c LEFT JOIN patient pt ON pt.id=c.patient_id LEFT JOIN professional pr ON pr.id=c.professional_id LEFT JOIN appointment a ON a.id=c.appointment_id`;
const chargeView = (c, now) => ({ id: c.id, patientId: c.patient_id, patientName: c.patient_name, phone: c.mobile || c.phone || '', professionalId: c.professional_id, professionalName: c.pr_name, appointmentId: c.appointment_id, packageId: c.package_id, quoteId: c.quote_id, installment: c.installment, description: c.description,
  amountCents: c.amount_cents, paidCents: c.paid, openCents: c.cancelled_at ? 0 : c.amount_cents - c.paid, dueDate: c.due_date, start: c.start_min == null ? null : c.start_min, appointmentStatus: c.a_status ?? null,
  status: c.cancelled_at ? 'cancelled' : c.paid >= c.amount_cents ? 'paid' : c.due_date < now ? 'late' : 'open',
  // Pagou antes e não foi atendido: a clínica decide devolver ou guardar para a próxima.
  credit: c.paid > 0 && ['cancelled', 'no_show'].includes(c.a_status) && !c.cancelled_at, cancelReason: c.cancel_reason, revision: c.revision });
const paymentView = p => ({ id: p.id, chargeId: p.charge_id, amountCents: p.amount_cents, method: p.method, paidOn: p.paid_on, payerName: p.payer_name, payerCpf: p.payer_cpf, reversedAt: p.reversed_at, reverseReason: p.reverse_reason, exported: Boolean(p.rs_export_id), createdAt: p.created_at });
const loadCharge = (ctx, id) => ctx.db.prepare(`${CHARGE} WHERE c.id=?`).get(id) ?? missing('Cobrança não encontrada');
export function getCharge(ctx, id) {
  const c = loadCharge(ctx, id);
  return { ...chargeView(c, today(ctx)), payments: ctx.db.prepare('SELECT * FROM payment WHERE charge_id=? ORDER BY created_at').all(id).map(paymentView), invoice: ctx.db.prepare('SELECT id,status,number,url,message FROM invoice WHERE charge_id=? ORDER BY created_at DESC LIMIT 1').get(id) ?? null };
}
function insertCharge(ctx, v) {
  const id = uid();
  ctx.db.prepare('INSERT INTO charge(id,patient_id,professional_id,appointment_id,package_id,quote_id,installment,description,amount_cents,due_date,competence,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, v.patientId ?? null, v.professionalId ?? null, v.appointmentId ?? null, v.packageId ?? null, v.quoteId ?? null, v.installment ?? '', v.description, v.amount, v.due, v.competence ?? v.due, ctx.user.id, ctx.stamp());
  return id;
}

/* ---------- Pacote ---------- */
const used = 'SELECT COUNT(*) FROM package_use u WHERE u.package_id=k.id';
const packageView = (k, now) => ({ id: k.id, patientId: k.patient_id, professionalId: k.professional_id, professionalName: k.pr_name, procedureId: k.procedure_id, name: k.name, total: k.total, used: k.used, left: k.total - k.used, priceCents: k.price_cents, validUntil: k.valid_until,
  status: k.cancelled_at ? 'cancelled' : k.used >= k.total ? 'finished' : k.valid_until && k.valid_until < now ? 'expired' : 'active', renew: !k.cancelled_at && k.total - k.used <= 1 });
export const listPackages = (ctx, patientId) => ctx.db.prepare(`SELECT k.*,(${used}) AS used,pr.name AS pr_name FROM package k JOIN professional pr ON pr.id=k.professional_id WHERE k.patient_id=? ORDER BY k.created_at DESC`).all(patientId).map(k => packageView(k, today(ctx)));
export function addPackage(ctx, body) {
  const p = patientRow(ctx, body.patientId ?? ''), pro = ctx.db.prepare('SELECT id FROM professional WHERE id=?').get(body.professionalId ?? '') ?? bad('Escolha o profissional'), proc = body.procedureId ? ctx.db.prepare('SELECT * FROM procedure_type WHERE id=?').get(body.procedureId) ?? bad('Procedimento inválido') : null;
  const total = int(body.total, 'Quantidade de sessões', { min: 1, max: 200 }), price = int(body.priceCents, 'Valor do pacote', { min: 1, max: 100_000_000 }), id = uid(), name = text(body.name, 'Nome do pacote', { max: 120 }) || `Pacote de ${total} sessões${proc ? `: ${proc.name}` : ''}`;
  if (body.validUntil && (!isDate(body.validUntil) || body.validUntil < today(ctx))) bad('Validade inválida');
  ctx.db.prepare('INSERT INTO package(id,patient_id,professional_id,procedure_id,name,total,price_cents,valid_until,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(id, p.id, pro.id, proc?.id ?? null, name, total, price, body.validUntil || null, ctx.user.id, ctx.stamp());
  const due = body.dueDate || today(ctx); if (!isDate(due)) bad('Vencimento inválido');
  const chargeId = insertCharge(ctx, { patientId: p.id, professionalId: pro.id, packageId: id, description: name, amount: price, due });
  audit(ctx, 'PACKAGE_SOLD', 'package', id, { total, cents: price });
  return { id, chargeId };
}
export function cancelPackage(ctx, id, body) {
  const k = ctx.db.prepare('SELECT * FROM package WHERE id=?').get(id) ?? missing('Pacote não encontrado');
  if (k.cancelled_at) bad('Este pacote já foi cancelado');
  const reason = text(body.reason, 'Motivo', { max: 300, required: true }), c = ctx.db.prepare(`${CHARGE} WHERE c.package_id=?`).get(id);
  ctx.db.prepare('UPDATE package SET cancelled_at=?,cancel_reason=? WHERE id=?').run(ctx.stamp(), reason, id);
  if (c && !c.cancelled_at && c.paid === 0) ctx.db.prepare('UPDATE charge SET cancelled_at=?,cancel_reason=?,revision=revision+1 WHERE id=?').run(ctx.stamp(), reason, c.id);
  audit(ctx, 'PACKAGE_CANCELLED', 'package', id, { paidCents: c?.paid ?? 0 });
  return { ok: true, paidCents: c?.paid ?? 0 };
}
const packageFor = (ctx, a) => ctx.db.prepare(`SELECT k.id FROM package k WHERE k.patient_id=? AND k.professional_id=? AND k.cancelled_at IS NULL AND (k.procedure_id IS NULL OR k.procedure_id IS ?) AND (k.valid_until IS NULL OR k.valid_until>=?) AND (${used})<k.total ORDER BY k.valid_until IS NULL,k.valid_until,k.created_at LIMIT 1`).get(a.patient_id, a.professional_id, a.procedure_id, a.date);

/**
 * Deixa o dinheiro igual à situação do atendimento. Pode rodar quantas vezes for: o resultado é o mesmo.
 * Atendido, ou falta que a regra cobra: desconta do pacote ou cria a cobrança. Desmarcado: cancela o que não foi pago.
 */
export function syncAppointment(ctx, id) {
  const { db } = ctx, a = db.prepare('SELECT a.*,pt.name AS proc FROM appointment a LEFT JOIN procedure_type pt ON pt.id=a.procedure_id WHERE a.id=?').get(id), c = db.prepare(`${CHARGE} WHERE c.appointment_id=?`).get(id), inPackage = db.prepare('SELECT 1 FROM package_use WHERE appointment_id=?').get(id);
  const over = ['done', 'no_show', 'cancelled'].includes(a.status), owes = over && a.charge === 1 && a.kind !== 'return';
  if (a.status === 'done') useMaterials(ctx, a);
  if (owes) {
    if (inPackage || (c && !c.cancelled_at)) return;
    const k = c ? null : packageFor(ctx, a);
    if (k) return void db.prepare('INSERT INTO package_use VALUES (?,?,?)').run(id, k.id, ctx.stamp());
    if (a.price_cents > 0) {
      if (c) db.prepare('UPDATE charge SET cancelled_at=NULL,cancel_reason=NULL,amount_cents=?,revision=revision+1 WHERE id=?').run(a.price_cents, c.id);
      else insertCharge(ctx, appointmentCharge(a));
    }
    return;
  }
  if (inPackage) db.prepare('DELETE FROM package_use WHERE appointment_id=?').run(id);
  if (c && !c.cancelled_at && c.paid === 0) {
    if (over || a.kind === 'return') db.prepare('UPDATE charge SET cancelled_at=?,cancel_reason=?,revision=revision+1 WHERE id=?').run(ctx.stamp(), 'O atendimento não aconteceu ou não é cobrado', c.id);
    else if (c.a_status === 'scheduled' && c.due_date === a.date && a.price_cents === c.amount_cents) return;
    else if (a.price_cents > 0) db.prepare('UPDATE charge SET amount_cents=?,due_date=?,competence=?,professional_id=?,revision=revision+1 WHERE id=?').run(a.price_cents, a.date, a.date, a.professional_id, c.id);
  }
}
const appointmentCharge = a => ({ patientId: a.patient_id, professionalId: a.professional_id, appointmentId: a.id, description: `${a.proc ?? 'Consulta'} em ${a.date.split('-').reverse().join('/')}${a.status === 'no_show' ? ' (falta)' : a.status === 'cancelled' ? ' (desmarcado em cima da hora)' : ''}`, amount: a.price_cents, due: a.date });
/** Receber antes de atender: cria a cobrança do atendimento marcado, se ainda não existir. */
export function chargeForAppointment(ctx, id) {
  const a = ctx.db.prepare('SELECT a.*,pt.name AS proc FROM appointment a LEFT JOIN procedure_type pt ON pt.id=a.procedure_id WHERE a.id=?').get(id) ?? missing('Atendimento não encontrado');
  const c = ctx.db.prepare('SELECT id,cancelled_at FROM charge WHERE appointment_id=?').get(id);
  if (c && !c.cancelled_at) return getCharge(ctx, c.id);
  if (ctx.db.prepare('SELECT 1 FROM package_use WHERE appointment_id=?').get(id)) bad('Este atendimento já foi descontado do pacote');
  if (a.kind === 'return' || a.price_cents === 0) bad('Este atendimento não tem valor a cobrar');
  if (['cancelled', 'no_show'].includes(a.status)) bad('Este atendimento não aconteceu');
  if (c) { ctx.db.prepare('UPDATE charge SET cancelled_at=NULL,cancel_reason=NULL,amount_cents=?,revision=revision+1 WHERE id=?').run(a.price_cents, c.id); return getCharge(ctx, c.id); }
  return getCharge(ctx, insertCharge(ctx, appointmentCharge(a)));
}

export function addCharge(ctx, body) {
  const p = body.patientId ? patientRow(ctx, body.patientId) : null, pro = body.professionalId || null, amount = int(body.amountCents, 'Valor', { min: 1, max: 100_000_000 }), first = body.dueDate || today(ctx);
  if (!isDate(first)) bad('Vencimento inválido');
  if (pro && !ctx.db.prepare('SELECT 1 FROM professional WHERE id=?').get(pro)) bad('Profissional inválido');
  const description = text(body.description, 'Descrição', { max: 160, required: true }), list = rule(() => installments(amount, body.installments ?? 1, first)), ids = list.map(x => insertCharge(ctx, { patientId: p?.id, professionalId: pro, description, installment: x.label, amount: x.amount, due: x.due, competence: first }));
  audit(ctx, 'CHARGE_CREATED', 'charge', ids[0], { cents: amount, installments: ids.length });
  return getCharge(ctx, ids[0]);
}
export function cancelCharge(ctx, id, body) {
  const c = loadCharge(ctx, id); checkRevision(c, body.revision);
  if (c.cancelled_at) bad('Esta cobrança já foi cancelada');
  if (c.paid > 0) bad('Estorne o pagamento antes de cancelar a cobrança');
  ctx.db.prepare('UPDATE charge SET cancelled_at=?,cancel_reason=?,revision=revision+1 WHERE id=?').run(ctx.stamp(), text(body.reason, 'Motivo', { max: 300, required: true }), id);
  audit(ctx, 'CHARGE_CANCELLED', 'charge', id, { cents: c.amount_cents });
  return getCharge(ctx, id);
}
export function listCharges(ctx, { filter = 'open', patientId = null, q = '', from = null, to = null }) {
  const where = ['1=1'], args = [], now = today(ctx);
  if (patientId) { where.push('c.patient_id=?'); args.push(patientId); }
  if (filter === 'open') where.push(`c.cancelled_at IS NULL AND c.amount_cents>${PAID}`);
  if (filter === 'late') { where.push(`c.cancelled_at IS NULL AND c.amount_cents>${PAID} AND c.due_date<?`); args.push(now); }
  if (filter === 'credit') where.push(`c.cancelled_at IS NULL AND a.status IN ('cancelled','no_show') AND a.charge=0 AND ${PAID}>0`);
  if (from) { where.push('c.due_date>=?'); args.push(from); } if (to) { where.push('c.due_date<=?'); args.push(to); }
  if (q) { where.push("(pt.search LIKE ? ESCAPE '\\' OR lower(c.description) LIKE ? ESCAPE '\\')"); const s = `%${q.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\\%_]/g, '\\$&')}%`; args.push(s, s); }
  const sql = where.join(' AND ');
  const rows = ctx.db.prepare(`${CHARGE} WHERE ${sql} ORDER BY c.due_date,patient_name LIMIT 300`).all(...args).map(c => chargeView(c, now));
  const sum = ctx.db.prepare(`SELECT COUNT(*) n,COALESCE(SUM(CASE WHEN c.cancelled_at IS NULL THEN c.amount_cents-${PAID} ELSE 0 END),0) v FROM charge c LEFT JOIN patient pt ON pt.id=c.patient_id LEFT JOIN appointment a ON a.id=c.appointment_id WHERE ${sql}`).get(...args);
  return { items: rows, total: sum.n, openCents: sum.v };
}

/* ---------- Pagamento e caixa ---------- */
const openSession = ctx => ctx.db.prepare('SELECT * FROM cash_session WHERE closed_at IS NULL').get() ?? null;
const drawer = (ctx, id) => ctx.db.prepare(`SELECT s.opening_cents + COALESCE((SELECT SUM(amount_cents) FROM payment WHERE session_id=s.id AND method='cash'),0) - COALESCE((SELECT SUM(amount_cents) FROM payment WHERE reverse_session_id=s.id AND method='cash'),0)
  + COALESCE((SELECT SUM(CASE kind WHEN 'in' THEN amount_cents ELSE -amount_cents END) FROM cash_move WHERE session_id=s.id),0) AS v FROM cash_session s WHERE s.id=?`).get(id).v;
export function pay(ctx, chargeId, body) {
  const c = loadCharge(ctx, chargeId), now = today(ctx); checkRevision(c, body.revision);
  if (c.cancelled_at) bad('Esta cobrança foi cancelada');
  const method = oneOf(body.method, Object.keys(METHODS), 'Forma de pagamento'), amount = int(body.amountCents, 'Valor recebido', { min: 1 }), paidOn = body.paidOn || now, open = c.amount_cents - c.paid;
  if (amount > open) bad(open ? `Falta receber só R$ ${(open / 100).toFixed(2).replace('.', ',')}` : 'Esta cobrança já está paga');
  if (!isDate(paidOn) || paidOn > now) bad('A data do pagamento não pode ser futura');
  if (method === 'cash' && paidOn !== now) bad('Dinheiro entra no caixa do dia. Para outra data, use a forma certa.');
  const s = openSession(ctx); if (method === 'cash' && !s) conflict('CASH_CLOSED', 'Abra o caixa antes de receber em dinheiro');
  const p = c.patient_id ? patientRow(ctx, c.patient_id) : null, id = uid();
  const payer = p ? { name: p.payer_kind === 'self' ? p.name : p.payer_kind === 'guardian' ? p.guardian_name : p.payer_name, cpf: payerCpf(p) } : { name: '', cpf: '' };
  ctx.db.prepare('INSERT INTO payment(id,charge_id,amount_cents,method,paid_on,payer_name,payer_cpf,session_id,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(id, c.id, amount, method, paidOn, payer.name, payer.cpf, s?.id ?? null, ctx.user.id, ctx.stamp());
  ctx.db.prepare('UPDATE charge SET revision=revision+1 WHERE id=?').run(c.id);
  audit(ctx, 'PAYMENT_RECEIVED', 'payment', id, { cents: amount, method });
  return { ...getCharge(ctx, c.id), paymentId: id };
}
export function reverse(ctx, id, body) {
  const p = ctx.db.prepare('SELECT * FROM payment WHERE id=?').get(id) ?? missing('Pagamento não encontrado');
  if (p.reversed_at) bad('Este pagamento já foi estornado');
  // A recepção desfaz o que fez hoje; o que já passou do dia é decisão da gestão.
  if (ctx.user.role === 'reception' && p.created_at.slice(0, 10) !== today(ctx)) forbidden('Pagamento de outro dia só a gestão estorna');
  const s = openSession(ctx); if (p.method === 'cash' && !s) conflict('CASH_CLOSED', 'Abra o caixa antes de devolver dinheiro');
  if (p.method === 'cash' && drawer(ctx, s.id) < p.amount_cents) bad('Não há esse valor na gaveta');
  ctx.db.prepare('UPDATE payment SET reversed_at=?,reversed_by=?,reverse_reason=?,reverse_session_id=? WHERE id=?').run(ctx.stamp(), ctx.user.id, text(body.reason, 'Motivo', { max: 300, required: true }), s?.id ?? null, id);
  ctx.db.prepare('UPDATE charge SET revision=revision+1 WHERE id=?').run(p.charge_id);
  audit(ctx, 'PAYMENT_REVERSED', 'payment', id, { cents: p.amount_cents, method: p.method, exported: Boolean(p.rs_export_id) });
  // O dinheiro voltou e o atendimento não aconteceu: a cobrança morre junto.
  const a = ctx.db.prepare('SELECT appointment_id FROM charge WHERE id=?').get(p.charge_id).appointment_id; if (a) syncAppointment(ctx, a);
  return { ...getCharge(ctx, p.charge_id), warnReceita: Boolean(p.rs_export_id) };
}
const sessionView = (ctx, s) => s && { id: s.id, openedAt: s.opened_at, openingCents: s.opening_cents, closedAt: s.closed_at, countedCents: s.counted_cents, expectedCents: s.closed_at ? s.expected_cents : drawer(ctx, s.id), notes: s.notes, moves: ctx.db.prepare('SELECT id,kind,amount_cents AS amountCents,reason,created_at AS createdAt FROM cash_move WHERE session_id=? ORDER BY created_at').all(s.id) };
export function cashDay(ctx) {
  const now = today(ctx), { db } = ctx;
  const due = db.prepare(`${CHARGE} WHERE c.cancelled_at IS NULL AND c.due_date<=? AND c.amount_cents>${PAID} AND (a.id IS NULL OR a.date<=?) AND NOT EXISTS (SELECT 1 FROM tiss_guide tg WHERE tg.charge_id=c.id) ORDER BY c.due_date DESC,a.start_min LIMIT 200`).all(now, now).map(c => chargeView(c, now));
  // Quem está na clínica hoje e ainda não tem cobrança aparece também, para receber antes de atender.
  const early = db.prepare(`SELECT a.id,a.start_min,a.price_cents,a.status,p.id AS pid,COALESCE(NULLIF(p.social_name,''),p.name) AS name,pr.name AS pro,pt.name AS proc FROM appointment a JOIN patient p ON p.id=a.patient_id JOIN professional pr ON pr.id=a.professional_id LEFT JOIN procedure_type pt ON pt.id=a.procedure_id
    WHERE a.date=? AND a.kind='visit' AND a.price_cents>0 AND a.status IN ('scheduled','confirmed','arrived','called','in_service') AND NOT EXISTS (SELECT 1 FROM charge c WHERE c.appointment_id=a.id AND c.cancelled_at IS NULL) ORDER BY a.start_min`).all(now)
    .filter(a => !packageFor(ctx, { ...db.prepare('SELECT * FROM appointment WHERE id=?').get(a.id) })).map(a => ({ appointmentId: a.id, start: a.start_min, amountCents: a.price_cents, status: a.status, patientId: a.pid, patientName: a.name, professionalName: a.pro, description: a.proc ?? 'Consulta' }));
  const got = db.prepare(`SELECT p.*,COALESCE(NULLIF(pt.social_name,''),pt.name,c.description) AS who,c.description FROM payment p JOIN charge c ON c.id=p.charge_id LEFT JOIN patient pt ON pt.id=c.patient_id WHERE p.paid_on=? ORDER BY p.created_at DESC`).all(now).map(p => ({ ...paymentView(p), who: p.who, description: p.description }));
  const byMethod = {}; for (const p of got) if (!p.reversedAt) byMethod[p.method] = (byMethod[p.method] ?? 0) + p.amountCents;
  return { date: now, session: sessionView(ctx, openSession(ctx)), lastClosed: sessionView(ctx, db.prepare('SELECT * FROM cash_session WHERE closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT 1').get() ?? null), due, early, received: got, byMethod, receivedCents: Object.values(byMethod).reduce((s, v) => s + v, 0) };
}
export function openCash(ctx, body) {
  if (openSession(ctx)) conflict('CASH_OPEN', 'O caixa já está aberto');
  const id = uid(), v = int(body.openingCents, 'Troco inicial', { max: 10_000_000 });
  ctx.db.prepare('INSERT INTO cash_session(id,opened_by,opened_at,opening_cents) VALUES (?,?,?,?)').run(id, ctx.user.id, ctx.stamp(), v); audit(ctx, 'CASH_OPENED', 'cash', id, { cents: v });
  return sessionView(ctx, openSession(ctx));
}
export function moveCash(ctx, body) {
  const s = openSession(ctx) ?? conflict('CASH_CLOSED', 'O caixa está fechado'), kind = oneOf(body.kind, ['in', 'out'], 'Movimento'), v = int(body.amountCents, 'Valor', { min: 1, max: 10_000_000 });
  if (kind === 'out' && drawer(ctx, s.id) < v) bad('Não há esse valor na gaveta');
  const id = uid(); ctx.db.prepare('INSERT INTO cash_move(id,session_id,kind,amount_cents,reason,created_by,created_at) VALUES (?,?,?,?,?,?,?)').run(id, s.id, kind, v, text(body.reason, 'Motivo', { max: 160, required: true }), ctx.user.id, ctx.stamp());
  audit(ctx, 'CASH_MOVED', 'cash', s.id, { kind, cents: v }); return sessionView(ctx, openSession(ctx));
}
export function closeCash(ctx, body) {
  const s = openSession(ctx) ?? conflict('CASH_CLOSED', 'O caixa já está fechado'), counted = int(body.countedCents, 'Valor contado', { max: 100_000_000 }), expected = drawer(ctx, s.id), notes = text(body.notes, 'Observação', { max: 500 });
  if (counted !== expected && !notes) conflict('CASH_DIFF', `O sistema esperava R$ ${(expected / 100).toFixed(2).replace('.', ',')}. Confira ou explique a diferença.`, { expected, counted });
  ctx.db.prepare('UPDATE cash_session SET closed_by=?,closed_at=?,expected_cents=?,counted_cents=?,notes=? WHERE id=?').run(ctx.user.id, ctx.stamp(), expected, counted, notes, s.id);
  audit(ctx, 'CASH_CLOSED', 'cash', s.id, { expected, counted }); return sessionView(ctx, ctx.db.prepare('SELECT * FROM cash_session WHERE id=?').get(s.id));
}
export const cashHistory = ctx => ctx.db.prepare('SELECT s.*,o.display_name AS who FROM cash_session s LEFT JOIN operator_account o ON o.id=s.closed_by WHERE s.closed_at IS NOT NULL ORDER BY s.closed_at DESC LIMIT 60').all().map(s => ({ ...sessionView(ctx, s), closedBy: s.who }));
export function pixFor(ctx, chargeId, cents) {
  const s = readSettings(ctx.db); if (!s.pixKey) bad('Cadastre a chave Pix em Ajustes, Clínica');
  const c = loadCharge(ctx, chargeId), v = cents ? int(cents, 'Valor', { min: 1, max: c.amount_cents - c.paid }) : c.amount_cents - c.paid; if (v <= 0) bad('Esta cobrança já está paga');
  return { cents: v, code: pixCode({ key: s.pixKey, name: s.pixName || s.clinicName, city: s.city.split(/[/,-]/)[0], cents: v, txid: c.id.replace(/-/g, '').slice(0, 25) }) };
}
export function receiptContent(ctx, id) {
  const p = ctx.db.prepare(`SELECT p.*,c.description,pt.name AS patient,pr.name AS pro,pr.council,pr.registry FROM payment p JOIN charge c ON c.id=p.charge_id LEFT JOIN patient pt ON pt.id=c.patient_id LEFT JOIN professional pr ON pr.id=c.professional_id WHERE p.id=?`).get(id) ?? missing('Pagamento não encontrado');
  if (p.reversed_at) bad('Este pagamento foi estornado');
  const v = (p.amount_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }), cpf = p.payer_cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  return { title: 'Recibo de pagamento', issuedAt: p.created_at, signLine: readSettings(ctx.db).clinicName, body: `Recebemos de ${p.payer_name || p.patient || 'cliente'}${cpf ? `, CPF ${cpf},` : ''} o valor de R$ ${v}, em ${p.paid_on.split('-').reverse().join('/')}, por ${METHODS[p.method].toLowerCase()}.\n\nReferente a: ${p.description}${p.patient ? `\nPaciente: ${p.patient}` : ''}${p.pro ? `\nProfissional: ${p.pro} ${[p.council, p.registry].filter(Boolean).join(' ')}` : ''}\n\nEste recibo não substitui a nota fiscal nem o recibo do Receita Saúde.` };
}

/* ---------- Orçamento ---------- */
export function quoteStatus(q, items, now) {
  const n = d => items.filter(i => i.decision === d).length;
  if (q.cancelled_at) return 'cancelled';
  if (items.length && n('approved') === items.length) return 'approved';
  if (items.length && n('refused') === items.length) return 'refused';
  if (n('approved')) return 'partial';
  if (q.valid_until && q.valid_until < now) return 'expired';
  return q.sent_at ? 'sent' : 'draft';
}
const itemTotal = i => i.qty * i.unit_cents - i.discount_cents;
function quoteView(ctx, q) {
  const items = ctx.db.prepare('SELECT * FROM quote_item WHERE quote_id=? ORDER BY position').all(q.id), sum = l => l.reduce((s, i) => s + itemTotal(i), 0);
  return { id: q.id, patientId: q.patient_id, patientName: q.patient_name, phone: q.mobile || q.phone || '', professionalId: q.professional_id, professionalName: q.pr_name, title: q.title, validUntil: q.valid_until, notes: q.notes, sentAt: q.sent_at, createdAt: q.created_at, status: quoteStatus(q, items, today(ctx)), revision: q.revision, totalCents: sum(items), approvedCents: sum(items.filter(i => i.decision === 'approved')), charged: Boolean(ctx.db.prepare('SELECT 1 FROM charge WHERE quote_id=? AND cancelled_at IS NULL').get(q.id)),
    items: items.map(i => ({ id: i.id, procedureId: i.procedure_id, description: i.description, tooth: i.tooth, surface: i.surface, qty: i.qty, unitCents: i.unit_cents, discountCents: i.discount_cents, totalCents: itemTotal(i), decision: i.decision, doneAt: i.done_at })) };
}
const QUOTE = `SELECT q.*,COALESCE(NULLIF(p.social_name,''),p.name) AS patient_name,p.mobile,p.phone,pr.name AS pr_name FROM quote q JOIN patient p ON p.id=q.patient_id JOIN professional pr ON pr.id=q.professional_id`;
const ownQuote = (ctx, q) => { if (ctx.user.role === 'professional' && q.professional_id !== ctx.user.professionalId) forbidden('Este orçamento é de outro profissional'); return q; };
const loadQuote = (ctx, id) => ownQuote(ctx, ctx.db.prepare(`${QUOTE} WHERE q.id=?`).get(id) ?? missing('Orçamento não encontrado'));
export const getQuote = (ctx, id) => quoteView(ctx, loadQuote(ctx, id));
export function listQuotes(ctx, { patientId = null } = {}) {
  const w = [], a = []; if (patientId) { w.push('q.patient_id=?'); a.push(patientId); } if (ctx.user.role === 'professional') { w.push('q.professional_id=?'); a.push(ctx.user.professionalId); }
  return ctx.db.prepare(`${QUOTE} ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY q.created_at DESC LIMIT 200`).all(...a).map(q => quoteView(ctx, q));
}
export function saveQuote(ctx, id, body) {
  const { db } = ctx, old = id ? loadQuote(ctx, id) : null, proId = ctx.user.role === 'professional' ? ctx.user.professionalId : body.professionalId ?? old?.professional_id;
  if (old) { checkRevision(old, body.revision); if (db.prepare("SELECT 1 FROM quote_item WHERE quote_id=? AND decision<>'pending'").get(id)) bad('Orçamento já respondido não muda. Faça um novo.'); }
  const p = old ? { id: old.patient_id } : patientRow(ctx, body.patientId ?? ''); if (!db.prepare('SELECT 1 FROM professional WHERE id=?').get(proId ?? '')) bad('Escolha o profissional');
  if (body.validUntil && !isDate(body.validUntil)) bad('Validade inválida');
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 100) bad('Coloque pelo menos um item');
  const key = id ?? uid(), title = text(body.title, 'Título', { max: 120, required: true }), notes = text(body.notes, 'Observações', { max: 2000 });
  if (old) db.prepare('UPDATE quote SET professional_id=?,title=?,valid_until=?,notes=?,revision=revision+1 WHERE id=?').run(proId, title, body.validUntil || null, notes, key);
  else db.prepare('INSERT INTO quote(id,patient_id,professional_id,title,valid_until,notes,created_by,created_at) VALUES (?,?,?,?,?,?,?,?)').run(key, p.id, proId, title, body.validUntil || null, notes, ctx.user.id, ctx.stamp());
  db.prepare('DELETE FROM quote_item WHERE quote_id=?').run(key);
  body.items.forEach((i, n) => {
    if (i.procedureId && !db.prepare('SELECT 1 FROM procedure_type WHERE id=?').get(i.procedureId)) bad('Procedimento inválido');
    const qty = int(i.qty ?? 1, 'Quantidade', { min: 1, max: 999 }), unit = int(i.unitCents, 'Valor', { max: 100_000_000 }), off = int(i.discountCents ?? 0, 'Desconto'); if (off > qty * unit) bad('O desconto não pode passar do valor');
    db.prepare('INSERT INTO quote_item(id,quote_id,procedure_id,description,tooth,surface,qty,unit_cents,discount_cents,position) VALUES (?,?,?,?,?,?,?,?,?,?)').run(uid(), key, i.procedureId || null, text(i.description, 'Item', { max: 160, required: true }), text(i.tooth, 'Dente', { max: 12 }), text(i.surface, 'Face', { max: 60 }), qty, unit, off, n);
  });
  audit(ctx, old ? 'QUOTE_UPDATED' : 'QUOTE_CREATED', 'quote', key); return getQuote(ctx, key);
}
export function decideQuote(ctx, id, body) {
  const { db } = ctx, q = loadQuote(ctx, id); checkRevision(q, body.revision); if (q.cancelled_at) bad('Este orçamento foi cancelado');
  const items = db.prepare('SELECT * FROM quote_item WHERE quote_id=?').all(id), yes = new Set(body.approved ?? []), pending = items.filter(i => i.decision === 'pending');
  if (!pending.length) bad('Este orçamento já foi respondido'); if ([...yes].some(x => !pending.find(i => i.id === x))) bad('Item inválido');
  for (const i of pending) db.prepare('UPDATE quote_item SET decision=?,decided_at=? WHERE id=?').run(yes.has(i.id) ? 'approved' : 'refused', ctx.stamp(), i.id);
  const total = pending.filter(i => yes.has(i.id)).reduce((s, i) => s + itemTotal(i), 0), first = body.dueDate || today(ctx); if (!isDate(first)) bad('Vencimento inválido');
  if (total > 0) for (const x of rule(() => installments(total, body.installments ?? 1, first))) insertCharge(ctx, { patientId: q.patient_id, professionalId: q.professional_id, quoteId: id, installment: x.label, description: q.title, amount: x.amount, due: x.due, competence: first });
  db.prepare('UPDATE quote SET revision=revision+1,sent_at=COALESCE(sent_at,?) WHERE id=?').run(ctx.stamp(), id); audit(ctx, 'QUOTE_DECIDED', 'quote', id, { approved: yes.size, refused: pending.length - yes.size, cents: total });
  return getQuote(ctx, id);
}
export function touchQuote(ctx, id, body) {
  const q = loadQuote(ctx, id), a = oneOf(body.action, ['sent', 'cancel'], 'Ação');
  if (a === 'cancel' && ctx.db.prepare(`SELECT 1 FROM charge c WHERE c.quote_id=? AND c.cancelled_at IS NULL`).get(id)) bad('Cancele antes as cobranças deste orçamento');
  ctx.db.prepare(`UPDATE quote SET ${a === 'sent' ? 'sent_at' : 'cancelled_at'}=?,revision=revision+1 WHERE id=?`).run(ctx.stamp(), q.id); audit(ctx, a === 'sent' ? 'QUOTE_SENT' : 'QUOTE_CANCELLED', 'quote', id); return getQuote(ctx, id);
}
/** Plano de tratamento é o orçamento aprovado em andamento. Quem marca como feito é o profissional. */
export function doneItem(ctx, id, body) {
  const i = ctx.db.prepare('SELECT i.*,q.professional_id FROM quote_item i JOIN quote q ON q.id=i.quote_id WHERE i.id=?').get(id) ?? missing('Item não encontrado');
  if (ctx.user.professionalId !== i.professional_id) forbidden('Só o profissional do orçamento marca o que foi feito'); if (i.decision !== 'approved') bad('Só item aprovado pode ser feito');
  ctx.db.prepare('UPDATE quote_item SET done_at=?,done_by=? WHERE id=?').run(body.done === false ? null : ctx.stamp(), body.done === false ? null : ctx.user.id, id); audit(ctx, 'QUOTE_ITEM_DONE', 'quote_item', id, { done: body.done !== false }); return getQuote(ctx, i.quote_id);
}
export function quoteContent(ctx, id) {
  const q = getQuote(ctx, id), pr = ctx.db.prepare('SELECT council,registry FROM professional WHERE id=?').get(q.professionalId), brl = c => `R$ ${(c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;
  return { title: 'Orçamento', issuedAt: ctx.stamp(), signer: q.professionalName, registry: [pr.council, pr.registry].filter(Boolean).join(' '), body: [`Paciente: ${q.patientName}`, q.title, '', ...q.items.map((i, n) => `${n + 1}. ${i.description}${i.tooth ? `, dente ${i.tooth}${i.surface ? ` ${i.surface}` : ''}` : ''}\n    ${i.qty} x ${brl(i.unitCents)}${i.discountCents ? `, desconto de ${brl(i.discountCents)}` : ''} = ${brl(i.totalCents)}`), '', `Total: ${brl(q.totalCents)}`, q.validUntil ? `Válido até ${q.validUntil.split('-').reverse().join('/')}` : '', q.notes].join('\n') };
}

/* ---------- Despesas ---------- */
const expenseView = (e, now) => ({ id: e.id, description: e.description, category: e.category, supplier: e.supplier, amountCents: e.amount_cents, dueDate: e.due_date, paidOn: e.paid_on, method: e.method, payoutId: e.payout_id, revision: e.revision, status: e.cancelled_at ? 'cancelled' : e.paid_on ? 'paid' : e.due_date < now ? 'late' : 'open' });
const loadExpense = (ctx, id) => ctx.db.prepare('SELECT * FROM expense WHERE id=?').get(id) ?? missing('Despesa não encontrada');
export function listExpenses(ctx, month) { const to = addDays(addMonths(`${month}-01`, 1), -1); return ctx.db.prepare('SELECT * FROM expense WHERE cancelled_at IS NULL AND (due_date BETWEEN ? AND ? OR (paid_on IS NULL AND due_date<?)) ORDER BY paid_on IS NOT NULL,due_date').all(`${month}-01`, to, `${month}-01`).map(e => expenseView(e, today(ctx))); }
export function addExpense(ctx, body) {
  const due = body.dueDate, months = int(body.months ?? 1, 'Repetir por meses', { min: 1, max: 24 }); if (!isDate(due)) bad('Vencimento inválido');
  const v = [text(body.description, 'Descrição', { max: 160, required: true }), oneOf(body.category, EXPENSE_CATEGORIES, 'Categoria'), text(body.supplier, 'Fornecedor', { max: 120 }), int(body.amountCents, 'Valor', { min: 1, max: 100_000_000 })], ids = [];
  for (let i = 0; i < months; i += 1) { const id = uid(), d = addMonths(due, i); ids.push(id); ctx.db.prepare('INSERT INTO expense(id,description,category,supplier,amount_cents,due_date,competence,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(id, ...v, d, d, ctx.user.id, ctx.stamp()); }
  audit(ctx, 'EXPENSE_CREATED', 'expense', ids[0], { cents: v[3], months }); return expenseView(loadExpense(ctx, ids[0]), today(ctx));
}
export function payExpense(ctx, id, body) {
  const e = loadExpense(ctx, id), now = today(ctx); checkRevision(e, body.revision); if (e.cancelled_at || e.paid_on) bad('Esta despesa já foi paga ou cancelada');
  const method = oneOf(body.method, Object.keys(METHODS).filter(m => m !== 'insurance'), 'Forma de pagamento'), on = body.paidOn || now; if (!isDate(on) || on > now) bad('A data do pagamento não pode ser futura');
  if (method === 'cash') { const s = openSession(ctx) ?? conflict('CASH_CLOSED', 'Abra o caixa antes de pagar em dinheiro'); if (on !== now) bad('Dinheiro sai do caixa do dia'); if (drawer(ctx, s.id) < e.amount_cents) bad('Não há esse valor na gaveta'); ctx.db.prepare("INSERT INTO cash_move VALUES (?,?,'out',?,?,?,?,?)").run(uid(), s.id, e.amount_cents, e.description, id, ctx.user.id, ctx.stamp()); }
  ctx.db.prepare('UPDATE expense SET paid_on=?,method=?,revision=revision+1 WHERE id=?').run(on, method, id); audit(ctx, 'EXPENSE_PAID', 'expense', id, { cents: e.amount_cents, method }); return expenseView(loadExpense(ctx, id), now);
}
export function cancelExpense(ctx, id, body) {
  const e = loadExpense(ctx, id); if (e.paid_on) bad('Despesa paga não pode ser cancelada'); if (e.payout_id) bad('Cancele o repasse, e não a despesa dele');
  ctx.db.prepare('UPDATE expense SET cancelled_at=?,cancel_reason=?,revision=revision+1 WHERE id=?').run(ctx.stamp(), text(body.reason, 'Motivo', { max: 300, required: true }), id); audit(ctx, 'EXPENSE_CANCELLED', 'expense', id);
}

/* ---------- Repasse ---------- */
/** Entra o que foi recebido e ainda não repassado. Estorno de algo já repassado volta como desconto. */
function payoutLines(ctx, professionalId, to) {
  const base = `SELECT p.id,p.amount_cents AS cents,p.paid_on AS paidOn,c.description,COALESCE(NULLIF(pt.social_name,''),pt.name) AS patient FROM payment p JOIN charge c ON c.id=p.charge_id LEFT JOIN patient pt ON pt.id=c.patient_id WHERE c.professional_id=?`;
  return [...ctx.db.prepare(`${base} AND p.legacy_key IS NULL AND p.reversed_at IS NULL AND p.paid_on<=? AND NOT EXISTS (SELECT 1 FROM payout_item i WHERE i.payment_id=p.id AND i.sign=1) ORDER BY p.paid_on`).all(professionalId, to).map(x => ({ ...x, sign: 1 })),
    ...ctx.db.prepare(`${base} AND p.reversed_at IS NOT NULL AND EXISTS (SELECT 1 FROM payout_item i WHERE i.payment_id=p.id AND i.sign=1) AND NOT EXISTS (SELECT 1 FROM payout_item i WHERE i.payment_id=p.id AND i.sign=-1) ORDER BY p.paid_on`).all(professionalId).map(x => ({ ...x, cents: -x.cents, sign: -1 }))];
}
export function payoutPreview(ctx, professionalId, to) {
  if (!isDate(to) || to > today(ctx)) bad('Escolha uma data até hoje');
  const p = ctx.db.prepare('SELECT id,name,payout_bp FROM professional WHERE id=?').get(professionalId) ?? missing('Profissional não encontrado'), lines = payoutLines(ctx, professionalId, to), base = lines.reduce((s, l) => s + l.cents, 0);
  return { professionalId, professionalName: p.name, rateBp: p.payout_bp, to, from: lines.reduce((m, l) => l.paidOn < m ? l.paidOn : m, to), baseCents: base, amountCents: share(base, p.payout_bp), lines };
}
export function closePayout(ctx, body) {
  const v = payoutPreview(ctx, body.professionalId ?? '', body.to ?? ''); if (!v.lines.length) bad('Não há recebimento para repassar neste período'); if (v.amountCents <= 0) bad(v.rateBp ? 'Os estornos passam dos recebimentos. Espere entrar mais.' : 'Defina o percentual de repasse deste profissional'); if (body.expectedCents !== v.amountCents) conflict('PAYOUT_CHANGED', 'Entrou ou saiu um pagamento agora há pouco. Confira de novo.');
  const id = uid(), at = ctx.stamp();
  ctx.db.prepare('INSERT INTO payout(id,professional_id,date_from,date_to,base_cents,rate_bp,amount_cents,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(id, v.professionalId, v.from, v.to, v.baseCents, v.rateBp, v.amountCents, ctx.user.id, at);
  for (const l of v.lines) ctx.db.prepare('INSERT INTO payout_item VALUES (?,?,?,?)').run(l.id, l.sign, id, l.cents);
  ctx.db.prepare('INSERT INTO expense(id,description,category,supplier,amount_cents,due_date,competence,payout_id,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(uid(), `Repasse até ${v.to.split('-').reverse().join('/')}: ${v.professionalName}`, 'Repasse a profissionais', v.professionalName, v.amountCents, today(ctx), v.to, id, ctx.user.id, at);
  audit(ctx, 'PAYOUT_CLOSED', 'payout', id, { cents: v.amountCents, lines: v.lines.length }); return { id, amountCents: v.amountCents };
}
export function listPayouts(ctx) {
  const own = ctx.user.role === 'professional';
  return ctx.db.prepare(`SELECT o.*,pr.name AS pr_name,e.paid_on FROM payout o JOIN professional pr ON pr.id=o.professional_id LEFT JOIN expense e ON e.payout_id=o.id ${own ? 'WHERE o.professional_id=?' : ''} ORDER BY o.date_to DESC,o.created_at DESC LIMIT 200`).all(...(own ? [ctx.user.professionalId] : [])).map(o => ({ id: o.id, professionalId: o.professional_id, professionalName: o.pr_name, from: o.date_from, to: o.date_to, baseCents: o.base_cents, rateBp: o.rate_bp, amountCents: o.amount_cents, paidOn: o.paid_on, status: o.cancelled_at ? 'cancelled' : o.paid_on ? 'paid' : 'closed' }));
}
export function payoutContent(ctx, id) {
  const o = ctx.db.prepare('SELECT o.*,pr.name AS pr_name,pr.council,pr.registry FROM payout o JOIN professional pr ON pr.id=o.professional_id WHERE o.id=?').get(id) ?? missing('Repasse não encontrado'); if (ctx.user.role === 'professional' && o.professional_id !== ctx.user.professionalId) forbidden();
  const l = ctx.db.prepare(`SELECT i.amount_cents AS c,p.paid_on,c.description,COALESCE(NULLIF(pt.social_name,''),pt.name,'') AS who FROM payout_item i JOIN payment p ON p.id=i.payment_id JOIN charge c ON c.id=p.charge_id LEFT JOIN patient pt ON pt.id=c.patient_id WHERE i.payout_id=? ORDER BY p.paid_on`).all(id), brl = c => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }), d = x => x.split('-').reverse().join('/');
  return { title: 'Demonstrativo de repasse', issuedAt: o.created_at, signer: o.pr_name, registry: [o.council, o.registry].filter(Boolean).join(' '), body: [`Profissional: ${o.pr_name}`, `Período: ${d(o.date_from)} a ${d(o.date_to)}`, '', ...l.map(x => `${d(x.paid_on)}   R$ ${brl(x.c)}   ${x.who}: ${x.description}`), '', `Total recebido: R$ ${brl(o.base_cents)}`, `Percentual: ${(o.rate_bp / 100).toLocaleString('pt-BR')}%`, `Repasse: R$ ${brl(o.amount_cents)}`].join('\n') };
}
export function cancelPayout(ctx, id, body) {
  const o = ctx.db.prepare('SELECT o.*,e.paid_on,e.id AS eid FROM payout o LEFT JOIN expense e ON e.payout_id=o.id WHERE o.id=?').get(id) ?? missing('Repasse não encontrado'); if (o.cancelled_at) bad('Este repasse já foi cancelado'); if (o.paid_on || !o.eid) bad('Repasse já pago não pode ser cancelado');
  const reason = text(body.reason, 'Motivo', { max: 300, required: true });
  if (ctx.db.prepare('SELECT 1 FROM payout_item a JOIN payout_item b ON b.payment_id=a.payment_id AND b.sign=-1 AND b.payout_id<>a.payout_id WHERE a.payout_id=? AND a.sign=1').get(id)) bad('Um repasse mais novo já desconta estornos deste. Cancele o mais novo antes.');
  ctx.db.prepare('DELETE FROM payout_item WHERE payout_id=?').run(id); ctx.db.prepare('UPDATE payout SET cancelled_at=?,cancel_reason=? WHERE id=?').run(ctx.stamp(), reason, id); ctx.db.prepare('UPDATE expense SET cancelled_at=?,cancel_reason=? WHERE id=?').run(ctx.stamp(), reason, o.eid); audit(ctx, 'PAYOUT_CANCELLED', 'payout', id);
}

/* ---------- Resultado ---------- */
export function result(ctx, month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? '')) bad('Mês inválido');
  const from = `${month}-01`, to = addDays(addMonths(from, 1), -1), { db } = ctx, one = (sql, ...a) => db.prepare(sql).get(...a).v ?? 0;
  const inn = (a, b) => one('SELECT SUM(amount_cents) v FROM payment WHERE reversed_at IS NULL AND paid_on BETWEEN ? AND ?', a, b), out = (a, b) => one('SELECT SUM(amount_cents) v FROM expense WHERE cancelled_at IS NULL AND paid_on BETWEEN ? AND ?', a, b);
  const months = Array.from({ length: 6 }, (_, i) => addMonths(from, i - 5)).map(m => { const e = addDays(addMonths(m, 1), -1); return { month: m.slice(0, 7), inCents: inn(m, e), outCents: out(m, e) }; });
  return { month, inCents: inn(from, to), outCents: out(from, to), months, openCents: one(`SELECT SUM(c.amount_cents-${PAID}) v FROM charge c WHERE c.cancelled_at IS NULL`), lateCents: one(`SELECT SUM(c.amount_cents-${PAID}) v FROM charge c WHERE c.cancelled_at IS NULL AND c.due_date<?`, today(ctx)), toPayCents: one('SELECT SUM(amount_cents) v FROM expense WHERE cancelled_at IS NULL AND paid_on IS NULL AND due_date<=?', to),
    byMethod: db.prepare('SELECT method,SUM(amount_cents) AS cents FROM payment WHERE reversed_at IS NULL AND paid_on BETWEEN ? AND ? GROUP BY method ORDER BY cents DESC').all(from, to),
    byProfessional: db.prepare("SELECT pr.name,SUM(p.amount_cents) AS cents FROM payment p JOIN charge c ON c.id=p.charge_id LEFT JOIN professional pr ON pr.id=c.professional_id WHERE p.reversed_at IS NULL AND p.paid_on BETWEEN ? AND ? GROUP BY c.professional_id ORDER BY cents DESC").all(from, to).map(x => ({ name: x.name ?? 'Sem profissional', cents: x.cents })),
    byCategory: db.prepare('SELECT category AS name,SUM(amount_cents) AS cents FROM expense WHERE cancelled_at IS NULL AND paid_on BETWEEN ? AND ? GROUP BY category ORDER BY cents DESC').all(from, to) };
}

/* ---------- Receita Saúde ---------- */
function rsRows(ctx, professionalId, from, to) {
  if (!isDate(from) || !isDate(to) || to < from) bad('Período inválido');
  const pr = ctx.db.prepare('SELECT * FROM professional WHERE id=?').get(professionalId) ?? missing('Profissional não encontrado'), professional = { profession: pr.profession, cpf: pr.cpf, receitaRegistry: pr.receita_registry };
  return ctx.db.prepare(`SELECT p.id,p.amount_cents,p.paid_on,p.payer_name,p.payer_cpf,p.method,pt.id AS patient_id,pt.name AS patient,pt.cpf AS patient_cpf,pt.payer_kind,pt.guardian_cpf,pt.payer_cpf AS other_cpf,a.date AS a_date FROM payment p JOIN charge c ON c.id=p.charge_id LEFT JOIN patient pt ON pt.id=c.patient_id LEFT JOIN appointment a ON a.id=c.appointment_id
    WHERE c.professional_id=? AND p.reversed_at IS NULL AND p.rs_export_id IS NULL AND p.method<>'insurance' AND p.paid_on BETWEEN ? AND ? ORDER BY p.paid_on,p.created_at`).all(professionalId, from, to).map(p => {
    // CPF completado depois do pagamento vale: a pendência some assim que o cadastro é corrigido.
    const payment = { id: p.id, cents: p.amount_cents, paidOn: p.paid_on, payerName: p.payer_name, payerCpf: p.payer_cpf || (p.patient_id ? payerCpf({ payer_kind: p.payer_kind, cpf: p.patient_cpf, guardian_cpf: p.guardian_cpf, payer_cpf: p.other_cpf }) : ''), patientId: p.patient_id, patientName: p.patient, patientCpf: p.patient_cpf ?? '', description: p.a_date ? `Atendimento em ${p.a_date.split('-').reverse().join('/')}` : 'Atendimentos de saude' };
    return { professional, payment, problems: rsProblems({ professional, payment }) };
  });
}
export function rsPreview(ctx, { professionalId, from, to }) {
  const rows = rsRows(ctx, professionalId, from, to);
  return { ready: rows.filter(r => !r.problems.length).length, readyCents: rows.filter(r => !r.problems.length).reduce((s, r) => s + r.payment.cents, 0), rows: rows.map(r => ({ ...r.payment, problems: r.problems })),
    exports: ctx.db.prepare('SELECT * FROM rs_export WHERE professional_id=? ORDER BY created_at DESC LIMIT 24').all(professionalId).map(e => ({ id: e.id, from: e.date_from, to: e.date_to, lines: e.lines, totalCents: e.total_cents, createdAt: e.created_at, undone: Boolean(e.undone_at), reversed: ctx.db.prepare('SELECT COUNT(*) n FROM payment WHERE rs_export_id=? AND reversed_at IS NOT NULL').get(e.id).n })) };
}
export function rsExport(ctx, body) {
  const rows = rsRows(ctx, body.professionalId ?? '', body.from, body.to).filter(r => !r.problems.length), csv = rule(() => rsFile(rows)), id = uid(), total = rows.reduce((s, r) => s + r.payment.cents, 0);
  ctx.db.prepare('INSERT INTO rs_export(id,professional_id,date_from,date_to,lines,total_cents,created_by,created_at) VALUES (?,?,?,?,?,?,?,?)').run(id, body.professionalId, body.from, body.to, rows.length, total, ctx.user.id, ctx.stamp());
  for (const r of rows) ctx.db.prepare('UPDATE payment SET rs_export_id=?,payer_cpf=? WHERE id=?').run(id, r.payment.payerCpf, r.payment.id);
  audit(ctx, 'RS_EXPORTED', 'rs_export', id, { lines: rows.length, cents: total }); return { id, csv, lines: rows.length, totalCents: total, fileName: `receita-saude-${body.from}-a-${body.to}.csv` };
}
/** Só para quando o arquivo não foi importado no e-CAC: os recebimentos voltam para a fila. */
export function rsUndo(ctx, id) {
  if (!ctx.db.prepare('UPDATE rs_export SET undone_at=? WHERE id=? AND undone_at IS NULL').run(ctx.stamp(), id).changes) missing('Exportação não encontrada');
  ctx.db.prepare('UPDATE payment SET rs_export_id=NULL WHERE rs_export_id=?').run(id); audit(ctx, 'RS_UNDONE', 'rs_export', id);
}
export const rsProfessionals = ctx => ctx.db.prepare('SELECT id,name,profession,cpf,receita_saude FROM professional WHERE active=1 ORDER BY name').all().filter(p => profession(p.profession).receitaSaude).map(p => ({ id: p.id, name: p.name, on: p.receita_saude === 1, hasCpf: Boolean(p.cpf) }));

/* ---------- Estoque ---------- */
const milli = (v, label, o = {}) => { const n = Math.round(Number(v) * 1000); if (!Number.isFinite(n) || n < (o.min ?? 0) || n > 1e12) bad(`${label}: valor inválido`); return n; };
const ITEM = 'SELECT s.*,COALESCE((SELECT SUM(delta_milli) FROM stock_move m WHERE m.item_id=s.id),0) AS balance FROM stock_item s';
/** Validade: supõe que o lote que vence antes sai antes, e mostra a data mais próxima do que ainda há. */
function nextExpiry(ctx, item) { let left = item.balance; for (const l of ctx.db.prepare("SELECT expires_on,delta_milli FROM stock_move WHERE item_id=? AND kind='in' AND expires_on IS NOT NULL ORDER BY expires_on DESC").all(item.id)) { left -= l.delta_milli; if (left <= 0 && item.balance > 0) return l.expires_on; } return item.balance > 0 ? ctx.db.prepare("SELECT MIN(expires_on) e FROM stock_move WHERE item_id=? AND kind='in'").get(item.id).e : null; }
const stockView = (ctx, s) => { const expiresOn = nextExpiry(ctx, s), now = today(ctx); return { id: s.id, name: s.name, code: s.code, unit: s.unit, min: s.min_milli / 1000, balance: s.balance / 1000, active: s.active === 1, revision: s.revision, expiresOn, alerts: [...(s.balance < 0 ? ['negative'] : s.balance <= s.min_milli && s.min_milli > 0 ? ['low'] : []), ...(expiresOn && expiresOn < now ? ['expired'] : expiresOn && expiresOn <= addDays(now, 30) ? ['expiring'] : [])] }; };
export const listStock = (ctx, all) => ctx.db.prepare(`${ITEM} ${all ? '' : 'WHERE s.active=1'} ORDER BY s.name COLLATE NOCASE`).all().map(s => stockView(ctx, s));
export function saveStock(ctx, id, body) {
  const old = id ? ctx.db.prepare('SELECT * FROM stock_item WHERE id=?').get(id) ?? missing('Item não encontrado') : null; if (old) checkRevision(old, body.revision);
  const v = [text(body.name, 'Nome', { max: 120, required: true }), text(body.code, 'Código', { max: 60 }), text(body.unit, 'Unidade', { max: 12 }) || 'un', milli(body.min ?? 0, 'Estoque mínimo'), body.active === false ? 0 : 1], key = id ?? uid();
  if (v[1] && ctx.db.prepare('SELECT 1 FROM stock_item WHERE code=? AND id<>?').get(v[1], key)) conflict('CODE_TAKEN', 'Outro item já usa este código');
  if (old) ctx.db.prepare('UPDATE stock_item SET name=?,code=?,unit=?,min_milli=?,active=?,revision=revision+1 WHERE id=?').run(...v, key); else ctx.db.prepare('INSERT INTO stock_item(name,code,unit,min_milli,active,id) VALUES (?,?,?,?,?,?)').run(...v, key);
  if (!old && Number(body.initial) > 0) moveStock(ctx, key, { kind: 'in', qty: body.initial, reason: 'Saldo inicial' });
  audit(ctx, old ? 'STOCK_UPDATED' : 'STOCK_CREATED', 'stock', key); return stockView(ctx, ctx.db.prepare(`${ITEM} WHERE s.id=?`).get(key));
}
export function moveStock(ctx, id, body) {
  const s = ctx.db.prepare(`${ITEM} WHERE s.id=?`).get(id) ?? missing('Item não encontrado'), kind = oneOf(body.kind, ['in', 'out', 'adjust'], 'Movimento'), q = milli(body.qty, 'Quantidade', { min: kind === 'adjust' ? 0 : 1 }), delta = kind === 'in' ? q : kind === 'out' ? -q : q - s.balance;
  if (kind === 'out' && q > s.balance) bad(`Só há ${s.balance / 1000} ${s.unit}`); if (kind === 'adjust' && !delta) bad('O saldo já é este'); if (body.expiresOn && !isDate(body.expiresOn)) bad('Validade inválida');
  ctx.db.prepare('INSERT INTO stock_move(id,item_id,kind,delta_milli,lot,expires_on,reason,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(uid(), id, kind, delta, text(body.lot, 'Lote', { max: 60 }), body.expiresOn || null, text(body.reason, 'Motivo', { max: 160, required: kind !== 'in' }), ctx.user.id, ctx.stamp());
  audit(ctx, 'STOCK_MOVED', 'stock', id, { kind, delta }); return stockView(ctx, ctx.db.prepare(`${ITEM} WHERE s.id=?`).get(id));
}
export const stockHistory = (ctx, id) => ctx.db.prepare(`SELECT m.*,o.display_name AS who FROM stock_move m LEFT JOIN operator_account o ON o.id=m.created_by WHERE m.item_id=? ORDER BY m.created_at DESC,m.rowid DESC LIMIT 100`).all(id).map(m => ({ id: m.id, kind: m.kind, delta: m.delta_milli / 1000, lot: m.lot, expiresOn: m.expires_on, reason: m.kind === 'use' ? 'Usado em atendimento' : m.reason, at: m.created_at, who: m.who }));
export const materials = (ctx, procedureId) => ctx.db.prepare('SELECT m.item_id AS itemId,m.qty_milli/1000.0 AS qty,s.name,s.unit FROM procedure_material m JOIN stock_item s ON s.id=m.item_id WHERE m.procedure_id=? ORDER BY s.name').all(procedureId);
export function saveMaterials(ctx, procedureId, body) {
  if (!ctx.db.prepare('SELECT 1 FROM procedure_type WHERE id=?').get(procedureId)) missing('Procedimento não encontrado'); if (!Array.isArray(body.items) || body.items.length > 60) bad('Lista inválida');
  ctx.db.prepare('DELETE FROM procedure_material WHERE procedure_id=?').run(procedureId);
  for (const i of body.items) { if (!ctx.db.prepare('SELECT 1 FROM stock_item WHERE id=?').get(i.itemId ?? '')) bad('Item inválido'); ctx.db.prepare('INSERT OR REPLACE INTO procedure_material VALUES (?,?,?)').run(procedureId, i.itemId, milli(i.qty, 'Quantidade', { min: 1 })); }
  audit(ctx, 'MATERIALS_UPDATED', 'procedure_type', procedureId, { items: body.items.length }); return materials(ctx, procedureId);
}
/** Falta de material não pode travar o atendimento: o saldo fica negativo e vira alerta para conferir. */
function useMaterials(ctx, a) {
  if (!a.procedure_id) return;
  for (const m of ctx.db.prepare('SELECT * FROM procedure_material WHERE procedure_id=?').all(a.procedure_id)) ctx.db.prepare("INSERT OR IGNORE INTO stock_move(id,item_id,kind,delta_milli,appointment_id,created_by,created_at) VALUES (?,?,'use',?,?,?,?)").run(uid(), m.item_id, -m.qty_milli, a.id, ctx.user.id, ctx.stamp());
}
