/** Clínica fictícia para demonstração e testes. Nenhum nome, CPF ou registro é de gente real. */
import { atomic } from '../server/src/db.mjs';
import { addDays, localDate, weekday } from '../domain/time.mjs';
import * as agenda from '../server/src/agenda.mjs';
import * as patients from '../server/src/patients.mjs';
import * as records from '../server/src/records.mjs';
import * as finance from '../server/src/finance.mjs';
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
