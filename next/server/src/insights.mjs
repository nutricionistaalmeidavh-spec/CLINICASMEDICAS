/** Relacionamento com o paciente, avisos do dia e relatórios. Nada aqui lê conteúdo clínico. */
import { operations } from '../../domain/legacy-rules.mjs';
import { addDays, ageOn, isDate, localDate } from '../../domain/time.mjs';
import { bad, missing, oneOf, text } from './errors.mjs';
import { audit, uid } from './db.mjs';
import { listStock } from './finance.mjs';
import { row as patientRow } from './patients.mjs';
import { readSettings } from './team.mjs';
import { autoStatus } from './autobackup.mjs';
import { declined } from './whatsapp.mjs';

const NAME = "COALESCE(NULLIF(p.social_name,''),p.name)", brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const first = name => name.trim().split(/\s+/)[0];
/** Telefone para o link do WhatsApp. Sem DDD não dá para saber a cidade, então não monta. */
export function waNumber(phone) { const d = String(phone ?? '').replace(/\D/g, '').replace(/^0+/, ''); return d.length === 10 || d.length === 11 ? `55${d}` : d.length >= 12 && d.startsWith('55') ? d : null; }
export function messageFor(ctx, kind, r) {
  const s = readSettings(ctx.db), c = { paciente: first(r.name), clinica: s.clinicName, titulo: 'o seu orçamento', valor: r.cents ? brl(r.cents) : '' };
  if (kind === 'quote') return operations.buildWhatsappMessage('orcamento', c); if (kind === 'payment') return operations.buildWhatsappMessage('cobranca', c);
  if (kind === 'birthday') return `Olá, ${c.paciente}! A equipe da ${s.clinicName} deseja um feliz aniversário.`; if (kind === 'package') return `Olá, ${c.paciente}. Aqui é da ${s.clinicName}. Seu pacote de sessões está acabando. Quer renovar?`;
  return operations.buildWhatsappMessage('retorno', c);
}
/** Quem vale um contato hoje. Quem já foi contatado pelo mesmo motivo nos últimos 30 dias não volta para a lista. */
export function contacts(ctx) {
  const { db } = ctx, now = localDate(ctx.now()), ago = n => addDays(now, -n), out = [], add = (kind, rows) => { for (const r of rows) if (!db.prepare('SELECT 1 FROM followup WHERE patient_id=? AND kind=? AND done_at>=?').get(r.id, kind, `${kind === 'birthday' ? ago(300) : ago(30)} 00:00:00`)) out.push({ kind, patientId: r.id, patientName: r.name, phone: r.phone, wa: waNumber(r.phone), detail: r.detail, message: messageFor(ctx, kind, r) }); };
  const cols = `p.id,${NAME} AS name,COALESCE(NULLIF(p.mobile,''),p.phone) AS phone`, future = "EXISTS (SELECT 1 FROM appointment f WHERE f.patient_id=p.id AND f.date>=? AND f.status IN ('scheduled','confirmed','arrived','called','in_service'))";
  add('payment', db.prepare(`SELECT ${cols},SUM(c.amount_cents-(SELECT COALESCE(SUM(amount_cents),0) FROM payment y WHERE y.charge_id=c.id AND y.reversed_at IS NULL)) AS cents,MIN(c.due_date) AS due FROM charge c JOIN patient p ON p.id=c.patient_id WHERE c.cancelled_at IS NULL AND c.due_date<? AND c.amount_cents>(SELECT COALESCE(SUM(amount_cents),0) FROM payment y WHERE y.charge_id=c.id AND y.reversed_at IS NULL) AND NOT EXISTS (SELECT 1 FROM tiss_guide tg WHERE tg.charge_id=c.id) GROUP BY p.id HAVING cents>0 ORDER BY due LIMIT 100`).all(ago(3)).map(r => ({ ...r, detail: `${brl(r.cents)} desde ${r.due.split('-').reverse().join('/')}` })));
  add('quote', db.prepare(`SELECT ${cols},MIN(q.sent_at) AS sent FROM quote q JOIN patient p ON p.id=q.patient_id WHERE q.cancelled_at IS NULL AND q.sent_at<? AND EXISTS (SELECT 1 FROM quote_item i WHERE i.quote_id=q.id AND i.decision='pending') GROUP BY p.id ORDER BY sent LIMIT 100`).all(`${ago(3)} 23:59:59`).map(r => ({ ...r, detail: `Orçamento sem resposta desde ${r.sent.slice(0, 10).split('-').reverse().join('/')}` })));
  add('package', db.prepare(`SELECT ${cols},k.total-(SELECT COUNT(*) FROM package_use u WHERE u.package_id=k.id) AS n FROM package k JOIN patient p ON p.id=k.patient_id WHERE k.cancelled_at IS NULL AND k.created_at>? GROUP BY p.id HAVING n<=1 LIMIT 100`).all(ago(365)).map(r => ({ ...r, detail: r.n ? 'Última sessão do pacote' : 'Pacote terminou' })));
  add('inactive', db.prepare(`SELECT ${cols},MAX(a.date) AS d FROM patient p JOIN appointment a ON a.patient_id=p.id AND a.status='done' WHERE p.active=1 AND NOT ${future} GROUP BY p.id HAVING d<? ORDER BY d DESC LIMIT 100`).all(now, ago(180)).map(r => ({ ...r, detail: `Último atendimento em ${r.d.split('-').reverse().join('/')}` })));
  const week = new Set(Array.from({ length: 8 }, (_, i) => addDays(now, i).slice(5)));
  add('birthday', db.prepare(`SELECT ${cols},p.birth_date AS b FROM patient p WHERE p.active=1 AND p.birth_date IS NOT NULL AND substr(p.birth_date,6) IN (${[...week].map(() => '?').join(',')}) LIMIT 100`).all(...week).map(r => ({ ...r, detail: `Aniversário em ${r.b.slice(8)}/${r.b.slice(5, 7)}, ${ageOn(r.b, `${now.slice(0, 5)}${r.b.slice(5)}`)} anos` })));
  const planned = db.prepare(`SELECT f.id AS fid,f.kind,f.note,f.due_on,${cols} FROM followup f JOIN patient p ON p.id=f.patient_id WHERE f.done_at IS NULL ORDER BY f.due_on LIMIT 200`).all().map(r => ({ id: r.fid, kind: r.kind, patientId: r.id, patientName: r.name, phone: r.phone, wa: waNumber(r.phone), detail: r.note || 'Retomar contato', dueOn: r.due_on, message: messageFor(ctx, r.kind, r) }));
  return { planned, suggested: out };
}
export function logContact(ctx, body) {
  const p = patientRow(ctx, body.patientId ?? ''), kind = oneOf(body.kind, ['return', 'quote', 'package', 'birthday', 'inactive', 'payment', 'other'], 'Motivo'), at = ctx.stamp(), outcome = text(body.outcome, 'Resultado', { max: 300, required: true });
  if (body.nextOn && !isDate(body.nextOn)) bad('Data inválida');
  if (body.id) { if (!ctx.db.prepare('UPDATE followup SET done_at=?,outcome=? WHERE id=? AND done_at IS NULL').run(at, outcome, body.id).changes) missing('Contato não encontrado'); }
  else ctx.db.prepare('INSERT INTO followup(id,patient_id,kind,due_on,done_at,outcome,created_by,created_at) VALUES (?,?,?,?,?,?,?,?)').run(uid(), p.id, kind, at.slice(0, 10), at, outcome, ctx.user.id, at);
  if (body.nextOn) ctx.db.prepare('INSERT INTO followup(id,patient_id,kind,note,due_on,created_by,created_at) VALUES (?,?,?,?,?,?,?)').run(uid(), p.id, kind, outcome, body.nextOn, ctx.user.id, at);
  audit(ctx, 'CONTACT_LOGGED', 'patient', p.id, { kind });
}
export const contactHistory = (ctx, patientId) => ctx.db.prepare('SELECT f.id,f.kind,f.outcome,f.done_at AS doneAt,f.due_on AS dueOn,f.note,o.display_name AS who FROM followup f LEFT JOIN operator_account o ON o.id=f.created_by WHERE f.patient_id=? ORDER BY COALESCE(f.done_at,f.due_on) DESC LIMIT 60').all(patientId);

/** Só conta o que a pessoa pode abrir. */
export function alerts(ctx, can) {
  const { db } = ctx, now = localDate(ctx.now()), n = (sql, ...a) => db.prepare(sql).get(...a).n, out = [], add = (count, label, to, tone = 'warn') => { if (count) out.push({ count, label, to, tone }); };
  if (can('receivables:read')) add(n(`SELECT COUNT(*) n FROM charge c WHERE c.cancelled_at IS NULL AND c.due_date<? AND c.amount_cents>(SELECT COALESCE(SUM(amount_cents),0) FROM payment p WHERE p.charge_id=c.id AND p.reversed_at IS NULL) AND NOT EXISTS (SELECT 1 FROM tiss_guide tg WHERE tg.charge_id=c.id)`, now), 'cobranças atrasadas', 'financeiro/receber');
  if (can('expenses:use')) add(n('SELECT COUNT(*) n FROM expense WHERE cancelled_at IS NULL AND paid_on IS NULL AND due_date<=?', addDays(now, 3)), 'contas para pagar até 3 dias', 'financeiro/despesas');
  if (can('stock:write')) add(listStock(ctx).filter(s => s.alerts.length).length, 'itens de estoque para conferir', 'estoque');
  if (can('crm:use')) { const c = contacts(ctx); add(c.planned.filter(x => x.dueOn <= now).length + c.suggested.length, 'pacientes para contatar', 'contatos', 'info'); }
  if (can('agenda:write') && ctx.user.role !== 'professional') { add(n("SELECT COUNT(*) n FROM booking_request WHERE status='pending'"), 'pedidos de horário pela internet', 'recepcao'); add(declined(ctx).length, 'pacientes avisaram que não vêm', 'recepcao'); }
  if (can('insurance:use')) add(n('SELECT COUNT(*) n FROM tiss_guide WHERE batch_id IS NULL AND cancelled_at IS NULL'), 'guias de convênio para enviar', 'convenios', 'info');
  if (can('backup:manage')) { const a = autoStatus(ctx); add(a.on && (a.error || (a.lastAt ?? '') < `${addDays(now, -2)} 00:00:00`) ? 1 : 0, 'backup automático com problema', 'ajustes/backup'); if (!a.on) add(1, 'backup automático desligado', 'ajustes/backup'); }
  if (ctx.user.professionalId) add(n('SELECT COUNT(*) n FROM exam WHERE professional_id=? AND reviewed_at IS NULL', ctx.user.professionalId), 'exames para revisar', 'dia');
  return out;
}
export function report(ctx, from, to) {
  if (!isDate(from) || !isDate(to) || to < from) bad('Período inválido'); const { db } = ctx, all = (sql, ...a) => db.prepare(sql).all(...a);
  const status = all('SELECT status,COUNT(*) n FROM appointment WHERE date BETWEEN ? AND ? GROUP BY status', from, to), count = s => status.find(x => x.status === s)?.n ?? 0, closed = count('done') + count('no_show');
  return { from, to, done: count('done'), noShow: count('no_show'), cancelled: count('cancelled'), noShowRate: closed ? Math.round(count('no_show') / closed * 1000) / 10 : 0, newPatients: db.prepare('SELECT COUNT(*) n FROM patient WHERE substr(created_at,1,10) BETWEEN ? AND ?').get(from, to).n,
    byProfessional: all(`SELECT pr.name,SUM(a.status='done') AS done,SUM(a.status='no_show') AS noShow,SUM(a.status='cancelled') AS cancelled,SUM(CASE WHEN a.status='done' THEN a.end_min-a.start_min ELSE 0 END) AS minutes FROM appointment a JOIN professional pr ON pr.id=a.professional_id WHERE a.date BETWEEN ? AND ? GROUP BY pr.id ORDER BY done DESC`, from, to),
    byProcedure: all(`SELECT COALESCE(t.name,'Consulta') AS name,COUNT(*) AS n FROM appointment a LEFT JOIN procedure_type t ON t.id=a.procedure_id WHERE a.status='done' AND a.date BETWEEN ? AND ? GROUP BY a.procedure_id ORDER BY n DESC LIMIT 20`, from, to),
    byOrigin: all(`SELECT COALESCE(NULLIF(how_found,''),'Não informado') AS name,COUNT(*) AS n FROM patient WHERE substr(created_at,1,10) BETWEEN ? AND ? GROUP BY 1 ORDER BY n DESC LIMIT 15`, from, to) };
}
