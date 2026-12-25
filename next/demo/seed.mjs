/** Clínica fictícia para demonstração e testes. Nenhum nome, CPF ou registro é de gente real. */
import { atomic } from '../server/src/db.mjs';
import { addDays, localDate, weekday } from '../domain/time.mjs';
import * as agenda from '../server/src/agenda.mjs';
import * as patients from '../server/src/patients.mjs';
import * as records from '../server/src/records.mjs';
import * as finance from '../server/src/finance.mjs';
import * as clinical from '../server/src/clinical.mjs';
import * as team from '../server/src/team.mjs';
export const PASSWORD = 'demonstracao';
/** CPF com dígitos verificadores certos, a partir de nove dígitos inventados. */
export function fakeCpf(n) { const d = String(n).padStart(9, '0').split('').map(Number); for (const k of [10, 11]) { const r = (d.reduce((s, x, i) => s + x * (k - i), 0) * 10) % 11; d.push(r === 10 ? 0 : r); } return d.join(''); }
const NAMES = [['Marina Teste Alves', '1988-04-12'], ['Caio Exemplo Prado', '1995-09-30'], ['Helena Amostra Reis', '1972-01-22'], ['Rafael Demo Nunes', '1983-06-05'], ['Beatriz Ensaio Lima', '1999-11-17'], ['Otávio Modelo Dias', '1965-03-08'], ['Lívia Fictícia Rocha', '2016-08-14'], ['Tiago Simulado Melo', '1991-12-02'], ['Sônia Teste Barros', '1958-07-19'], ['Igor Exemplo Castro', '2001-02-25']];
export async function seed(app) {
  const { ctx, auth } = app, today = localDate(ctx.now()), as = u => ({ ...ctx, user: u });
  return atomic(ctx.db, () => {
    const setup = as({ id: 'seed', role: 'admin', professionalId: null });
    team.updateSettings(setup, { clinicName: 'Clínica Demonstração', address: 'Rua Fictícia, 100', city: 'Ribeirão Preto/SP', phone: '(16) 0000-0000', revision: 0 });
    const hours = Object.fromEntries([1, 2, 3, 4, 5, 6, 0].map(d => [d, [{ start: '08:00', end: '12:00' }, { start: '13:00', end: '18:00' }]]));
    const ana = team.saveProfessional(setup, null, { name: 'Dra. Ana Demonstração', profession: 'medicina', specialty: 'Clínica geral', council: 'CRM', registry: '000000/SP', color: 'teal', defaultMinutes: 30, defaultPriceCents: 25000, noShowCharges: false, payoutBp: 6000, hours });
    const bruno = team.saveProfessional(setup, null, { name: 'Bruno Exemplo', profession: 'psicologia', council: 'CRP', registry: '06/000000', color: 'grape', defaultMinutes: 50, defaultPriceCents: 18000, noShowCharges: true, payoutBp: 7000, hours });
    const clara = team.saveProfessional(setup, null, { name: 'Clara Modelo', profession: 'fisioterapia', council: 'CREFITO', registry: '3/00000-F', color: 'orange', defaultMinutes: 40, defaultPriceCents: 14000, hours });
    const r1 = team.saveSimple(setup, 'room', null, { name: 'Sala 1' }), r2 = team.saveSimple(setup, 'room', null, { name: 'Sala 2' });
    const consulta = team.saveSimple(setup, 'procedure_type', null, { name: 'Consulta', minutes: 30, priceCents: 25000 }), sessao = team.saveSimple(setup, 'procedure_type', null, { name: 'Sessão de psicoterapia', minutes: 50, priceCents: 18000 });
    team.saveSimple(setup, 'procedure_type', null, { name: 'Sessão de fisioterapia', minutes: 40, priceCents: 14000 });
    team.saveSimple(setup, 'document_template', null, { name: 'Declaração de comparecimento', body: 'Declaro que {paciente_nome}, CPF {paciente_cpf}, compareceu à {nome_clinica} no dia {data} para atendimento.\n\n{cidade_clinica}, {data}.' });
    team.saveSimple(setup, 'document_template', null, { name: 'Recibo simples de comparecimento', body: 'Recebemos {paciente_nome} para atendimento em {data}.' });
    const users = {};
    for (const [k, displayName, role, professionalId] of [['admin', 'Administração', 'admin'], ['gestao', 'Gestão', 'manager'], ['recepcao', 'Recepção', 'reception'], ['ana', 'Dra. Ana Demonstração', 'professional', ana.id], ['bruno', 'Bruno Exemplo', 'professional', bruno.id]]) users[k] = auth.insert(setup, { username: k, password: PASSWORD, displayName, role, professionalId });
    const desk = as(users.recepcao), people = NAMES.map(([name, birthDate], i) => patients.save(desk, null, { name, birthDate, cpf: i === 4 ? '' : fakeCpf(100200300 + i * 7919), mobile: `(16) 90000-00${10 + i}`, city: 'Ribeirão Preto', state: 'SP', ...(i === 6 ? { guardianName: 'Paula Fictícia Rocha', guardianRelation: 'Mãe', guardianCpf: fakeCpf(300200100), payerKind: 'guardian' } : {}) }));
    // Uma consulta de duas semanas atrás, já registrada.
    const past = addDays(today, -14), doctor = as(users.ana);
    const old = agenda.create(desk, { patientId: people[0].id, professionalId: ana.id, roomId: r1.id, procedureId: consulta.id, date: past, start: '09:00', durationMin: 30 });
    ctx.db.prepare("UPDATE appointment SET status='done',charge=1 WHERE id=?").run(old.id);
    const rec = records.open(doctor, { appointmentId: old.id });
    records.finalize(doctor, rec.id, { revision: 0, data: { subjective: 'Texto fictício: dor de cabeça há três dias.', bloodPressure: '120/80', weight: 68, height: 1.65, assessment: 'Texto fictício: cefaleia tensional.', plan: 'Texto fictício: hidratação, repouso e retorno se persistir.' } });
    const debt = ctx.db.prepare('SELECT id,revision FROM charge WHERE appointment_id=?').get(old.id);
    finance.pay(desk, debt.id, { method: 'pix', amountCents: 25000, paidOn: past, revision: debt.revision });
    patients.save(doctor, people[0].id, { name: people[0].name, revision: people[0].revision, clinical: { allergies: 'Dipirona (fictício)', conditions: '', medications: '', bloodType: 'O+' } });
    [[0, ana, r1, consulta, '08:30'], [1, ana, r1, consulta, '09:30'], [2, ana, r1, consulta, '10:30'], [3, ana, r1, consulta, '14:00'], [8, clara, null, null, '09:00'], [9, clara, null, null, '15:00']].forEach(([i, p, room, proc, start]) => agenda.create(desk, { patientId: people[i].id, professionalId: p.id, roomId: room?.id, procedureId: proc?.id, date: today, start, durationMin: proc ? 30 : 40 }));
    agenda.create(desk, { patientId: people[4].id, professionalId: bruno.id, roomId: r2.id, procedureId: sessao.id, date: today, start: '10:00', durationMin: 50, repeat: { freq: 'week', interval: 1, count: 8 } });
    agenda.create(desk, { patientId: people[7].id, professionalId: bruno.id, roomId: r2.id, procedureId: sessao.id, date: today, start: '14:00', durationMin: 50 });
    agenda.addWaitlist(desk, { patientId: people[5].id, professionalId: ana.id, preference: 'De manhã' });
    team.addBlock(desk, { professionalId: ana.id, dateFrom: today, dateTo: today, start: '16:00', end: '17:00', reason: 'Reunião' });
    return { ana, bruno, clara, r1, r2, consulta, sessao, people, users, weekday: weekday(today) };
  });
}
/** Movimento de vários meses, para a clínica de demonstração não abrir vazia. Os testes de regra usam só o `seed`. */
export async function enrich(app, d) {
  const { ctx, auth } = app, today = localDate(ctx.now()), at = `${today} 08:00:00`, as = u => ({ ...ctx, user: u }), setup = as({ id: 'seed', role: 'admin', professionalId: null }), desk = as(d.users.recepcao), doctor = as(d.users.ana);
  return atomic(ctx.db, () => {
    const hours = Object.fromEntries([1, 2, 3, 4, 5, 6, 0].map(x => [x, [{ start: '08:00', end: '12:00' }, { start: '13:00', end: '18:00' }]]));
    const s = team.readSettings(ctx.db); team.updateSettings(setup, { ...s, pixKey: 'pix@clinica-demonstracao.test', pixName: 'Clinica Demonstracao' });
    const edite = team.saveProfessional(setup, null, { name: 'Dr. Édson Fictício', profession: 'odontologia', council: 'CRO', registry: 'SP 000000', color: 'blue', defaultMinutes: 40, defaultPriceCents: 16000, payoutBp: 5000, cpf: fakeCpf(400500600), receitaSaude: true, hours });
    const users = { edson: auth.insert(setup, { username: 'edson', password: PASSWORD, displayName: 'Dr. Édson Fictício', role: 'professional', professionalId: edite.id }), clara: auth.insert(setup, { username: 'clara', password: PASSWORD, displayName: 'Clara Modelo', role: 'professional', professionalId: d.clara.id }) };
    const rest = team.saveSimple(setup, 'procedure_type', null, { name: 'Restauração', minutes: 40, priceCents: 28000 }), fisio = ctx.db.prepare("SELECT id FROM procedure_type WHERE name='Sessão de fisioterapia'").get().id;
    // Meses anteriores: cada profissional com os seus pacientes, quase tudo pago.
    const pay = ['pix', 'pix', 'credit', 'debit', 'pix', 'credit'], ORIGIN = ['Indicação', 'Instagram', 'Google', 'Indicação', 'Passou na frente', 'Google', 'Indicação', 'Instagram', 'Indicação', 'Google'];
    d.people.forEach((p, i) => ctx.db.prepare('UPDATE patient SET how_found=?,created_at=? WHERE id=?').run(ORIGIN[i], `${addDays(today, -(i * 17 + 3))} 09:00:00`, p.id));
    let n = 0; for (let back = 168; back > 0; back -= 1) { const date = addDays(today, -back), wd = weekday(date); if (wd === 0 || wd === 6) continue;
      for (const [pro, proc, price, min, who] of [[d.ana, d.consulta, 25000, 30, [0, 1, 2, 3, 5]], [d.bruno, d.sessao, 18000, 50, [4, 7]], [d.clara, { id: fisio }, 14000, 40, [8, 9]], [edite, rest, 28000, 40, [3, 6, 9]]]) {
        n += 1; if ((n * 7) % 5 > (back > 90 ? 0 : 1)) continue; const id = `demo-a-${n}`, pt = d.people[who[n % who.length]], start = 480 + (n % 7) * 60, miss = n % 17 === 0;
        ctx.db.prepare("INSERT INTO appointment(id,patient_id,professional_id,procedure_id,date,start_min,end_min,status,kind,price_cents,charge,notes,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,'visit',?,?,'',?,?,?)").run(id, pt.id, pro.id, proc.id, date, start, start + min, miss ? 'no_show' : 'done', price, miss ? 0 : 1, 'seed', at, at);
        if (miss) continue; const c = `demo-c-${n}`, open = back < 20 && n % 13 === 0;
        ctx.db.prepare('INSERT INTO charge(id,patient_id,professional_id,appointment_id,installment,description,amount_cents,due_date,competence,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(c, pt.id, pro.id, id, '', `${ctx.db.prepare('SELECT name FROM procedure_type WHERE id=?').get(proc.id).name} em ${date.split('-').reverse().join('/')}`, price, date, date, 'seed', at);
        if (!open) finance.pay(desk, c, { method: pay[n % 6], amountCents: price, paidOn: date, revision: 0 });
      }
    }
    for (let m = 5; m >= 0; m -= 1) { const base = addDays(`${today.slice(0, 7)}-15`, -30 * m).slice(0, 7); for (const [description, category, v, dd] of [['Aluguel', 'Aluguel e condomínio', 180000, '05'], ['Energia e internet', 'Água, luz e internet', 41000 + m * 1300, '12'], ['Salário da recepção', 'Salários', 160000, '05'], ['Luvas, máscaras e anestésico', 'Materiais e insumos', 38000 + m * 2100, '20']]) { const e = finance.addExpense(setup, { description, category, supplier: '', amountCents: v, dueDate: `${base}-${dd}`, months: 1 }); if (`${base}-${dd}` <= today) finance.payExpense(setup, e.id, { method: 'pix', paidOn: `${base}-${dd}`, revision: e.revision }); } }
    const p1 = finance.payoutPreview(setup, d.ana.id, addDays(today, -30)); finance.closePayout(setup, { professionalId: d.ana.id, to: addDays(today, -30), expectedCents: p1.amountCents });
    finance.openCash(desk, { openingCents: 10000 }); finance.addPackage(desk, { patientId: d.people[4].id, professionalId: d.bruno.id, procedureId: d.sessao.id, total: 8, priceCents: 129600 });
    for (const [name, unit, min, initial, exp] of [['Luva de procedimento M', 'cx', 4, 11, 400], ['Anestésico (tubete)', 'un', 30, 24, 200], ['Resina A2', 'un', 2, 5, 18], ['Gaze estéril', 'pct', 20, 85, 500]]) { const i = finance.saveStock(setup, null, { name, unit, min }); finance.moveStock(setup, i.id, { kind: 'in', qty: initial, lot: 'L-DEMO', expiresOn: addDays(today, exp) }); if (/Resina|Anest/.test(name)) finance.saveMaterials(setup, rest.id, { items: [...finance.materials(setup, rest.id), { itemId: i.id, qty: /Resina/.test(name) ? 0.1 : 1 }] }); }
    const dentist = as(users.edson), igor = d.people[9].id; for (const [tooth, condition, surfaces] of [['16', 'carie', ['oclusal']], ['26', 'restauracao', ['oclusal', 'mesial']], ['36', 'ausente', []], ['11', 'fratura', ['incisal']], ['46', 'endodontia', []]]) clinical.addMark(dentist, igor, { tooth, condition, surfaces });
    const q = finance.saveQuote(dentist, null, { patientId: igor, title: 'Plano de tratamento', validUntil: addDays(today, 30), items: [{ procedureId: rest.id, description: 'Restauração', tooth: '16', surface: 'oclusal', unitCents: 28000 }, { description: 'Reparo de fratura', tooth: '11', surface: 'incisal', unitCents: 32000 }, { description: 'Implante', tooth: '36', unitCents: 280000, discountCents: 20000 }] });
    ctx.db.prepare('UPDATE quote SET sent_at=? WHERE id=?').run(`${addDays(today, -6)} 10:00:00`, q.id);
    for (const [back, gl, ch] of [[180, 112, 221], [90, 104, 205], [4, 96, 188]]) clinical.saveExam(doctor, d.people[0].id, { collectedOn: addDays(today, -back), lab: 'Laboratório Fictício', reviewed: back > 30, results: [{ marker: 'Glicose', value: gl, unit: 'mg/dL', min: 70, max: 99 }, { marker: 'Colesterol total', value: ch, unit: 'mg/dL', max: 190 }] });
    const physio = as(users.clara), rec = records.open(physio, { patientId: d.people[8].id, template: 'fis-avaliacao' });
    records.finalize(physio, rec.id, { revision: 0, data: { subjective: 'Texto fictício: dor no joelho direito ao subir escada.', map: [{ side: 'front', kind: 'Dor', x: 44, y: 73 }, { side: 'back', kind: 'Limitação', x: 50, y: 40 }], pain: 6, rom: { 'Joelho: flexão': { Direito: 110, Esquerdo: 135 } }, force: { 'Joelho: extensores': { Direito: 4, Esquerdo: 5 } }, assessment: 'Texto fictício: limitação funcional.', plan: 'Texto fictício: fortalecimento, 10 sessões.' } });
    clinical.addTask(doctor, { patientId: d.people[1].id, title: 'Ver resultado do exame', dueOn: addDays(today, 2) });
    return { ...d, edson: edite, rest, users: { ...d.users, ...users } };
  });
}
