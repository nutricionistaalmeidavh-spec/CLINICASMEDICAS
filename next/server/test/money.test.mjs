import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { client, clock, start } from './helpers.mjs';
import { crc16, installments, pixCode, pixKey, rsFile, share } from '../../domain/money.mjs';
import { fakeCpf } from '../../demo/seed.mjs';

test('regras vindas do sistema antigo continuam iguais às dele', () => {
  const norm = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8').replace(/require\('\.\/([\w-]+)(\.\w+)?'\)/g, "require('$1')");
  for (const [a, b] of [['odontology-model', 'core'], ['supernumerary-model', 'core'], ['operations-model', 'core'], ['import-model', 'core'], ['xlsx-node', 'core'], ['fiscal-core', 'modules/fiscal'], ['focus-client', 'modules/fiscal']]) assert.equal(norm(`../../domain/legacy/${a}.cjs`), norm(`../../../js/${b}/${a}.js`), a);
});
test('centavos: parcelas somam o total, repasse e Pix', () => {
  assert.deepEqual(installments(10000, 3, '2026-01-31').map(x => [x.amount, x.due]), [[3334, '2026-01-31'], [3333, '2026-02-28'], [3333, '2026-03-31']]);
  assert.equal(share(333, 5000), 167); assert.equal(share(-333, 5000), -167);
  // Exemplo do manual do BR Code do Banco Central.
  const sample = '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304'; assert.equal(crc16(sample), '1D3D');
  const code = pixCode({ key: 'a@b.com', name: 'Clínica São José', city: 'Ribeirão Preto', cents: 12345, txid: 'abc-1' }); assert.match(code, /5406123\.45/); assert.match(code, /5916CLINICA SAO JOSE6014RIBEIRAO PRETO/); assert.equal(crc16(code.slice(0, -4)), code.slice(-4));
  assert.equal(pixKey('(+55) 16 99999-0000'.replace('(+55)', '+55')), '+5516999990000'); assert.throws(() => pixKey('16999990000'));
});
test('Receita Saúde: 16 colunas na ordem do manual, sem ponto e vírgula solto', () => {
  const professional = { profession: 'psicologia', cpf: fakeCpf(1), receitaRegistry: '' }, payment = { paidOn: '2026-06-09', cents: 18005, payerCpf: fakeCpf(2), patientCpf: fakeCpf(3), description: 'Sessão; nº 1' };
  const cols = rsFile([{ professional, payment }]).trim().split(';'); assert.equal(cols.length, 16);
  assert.deepEqual(cols, ['09/06/2026', 'R01.001.001', '255', '180,05', '', 'Sessao n 1', 'PF', fakeCpf(2), fakeCpf(3), '', '', '', '', 'S', fakeCpf(1), '']);
  assert.throws(() => rsFile([{ professional, payment }, { professional, payment: { ...payment, paidOn: '2025-12-31' } }]), /mesmo ano/); assert.throws(() => rsFile(Array(1001).fill({ professional, payment })), /1000/);
});

const attend = async (ana, a) => { await ana.post(`/api/appointments/${a.id}/status`, { status: 'arrived', revision: a.revision }); await ana.post(`/api/appointments/${a.id}/status`, { status: 'in_service', revision: a.revision + 1 }); const r = (await ana.post('/api/records', { appointmentId: a.id })).body; const f = await ana.post(`/api/records/${r.id}/finalize`, { revision: 0, data: { subjective: 'x', evolution: 'x' } }); assert.equal(f.status, 200, JSON.stringify(f.body)); };

test('um mês fecha com a conta feita à mão', async t => {
  const now = clock(new Date(2026, 5, 10, 9, 0)), s = await start({ now }); t.after(() => s.app.close());
  const desk = await s.as('recepcao'), admin = await s.as('admin'), ana = await s.as('ana'), { ana: pro, people } = s.data;
  const list = (await ana.get('/api/agenda?from=2026-06-10&to=2026-06-10')).body.items; assert.equal(list.length, 4);
  await attend(ana, list[0]); await attend(ana, list[1]); // 2 x 250,00
  let day = (await desk.get('/api/cash')).body; assert.deepEqual(day.due.filter(c => c.professionalId === pro.id).map(c => c.openCents), [25000, 25000]); assert.ok(day.early.some(e => e.appointmentId === list[2].id));
  const [c1, c2] = day.due;
  assert.equal((await desk.post(`/api/charges/${c1.id}/payments`, { method: 'cash', amountCents: 10000, revision: 0 })).body.code, 'CASH_CLOSED');
  await desk.post('/api/cash/open', { openingCents: 5000 });
  const p1 = (await desk.post(`/api/charges/${c1.id}/payments`, { method: 'cash', amountCents: 10000, revision: 0 })).body; assert.equal(p1.openCents, 15000);
  assert.equal((await desk.post(`/api/charges/${c1.id}/payments`, { method: 'pix', amountCents: 15001, revision: 1 })).status, 400, 'não recebe mais do que falta');
  assert.equal((await desk.post(`/api/charges/${c1.id}/payments`, { method: 'pix', amountCents: 15000, revision: 1 })).body.status, 'paid');
  await desk.post(`/api/charges/${c2.id}/payments`, { method: 'credit', amountCents: 25000, revision: 0 });
  // Paga antes de atender; o paciente desmarca; vira crédito e o estorno limpa tudo.
  const early = (await desk.post(`/api/appointments/${list[2].id}/charge`)).body, paid = (await desk.post(`/api/charges/${early.id}/payments`, { method: 'cash', amountCents: 25000, revision: early.revision })).body;
  await desk.post(`/api/appointments/${list[2].id}/status`, { status: 'cancelled', reason: 'Viagem', revision: list[2].revision });
  assert.equal((await desk.post('/api/charges/search', { filter: 'credit' })).body.items.length, 1);
  assert.equal((await desk.post(`/api/payments/${paid.paymentId}/reverse`, { reason: 'Desmarcou' })).status, 200); assert.equal((await desk.get(`/api/charges/${early.id}`)).body.status, 'cancelled');
  await desk.post('/api/cash/move', { kind: 'out', amountCents: 3000, reason: 'Café' });
  // Gaveta: 50 + 100 + 250 - 250 - 30 = 120
  assert.equal((await desk.get('/api/cash')).body.session.expectedCents, 12000);
  assert.equal((await desk.post('/api/cash/close', { countedCents: 11900 })).body.code, 'CASH_DIFF'); assert.equal((await desk.post('/api/cash/close', { countedCents: 11900, notes: 'Faltou 1 real' })).status, 200);
  assert.throws(() => s.app.ctx.db.prepare('UPDATE payment SET amount_cents=1').run(), /estorno/); assert.throws(() => s.app.ctx.db.prepare('DELETE FROM payment').run(), /estorno/); assert.throws(() => s.app.ctx.db.prepare('UPDATE cash_session SET counted_cents=0').run(), /Caixa fechado/);
  // Repasse de 60% sobre 500,00 de hoje + 250,00 de maio = 450,00.
  const pre = (await admin.get(`/api/payouts/preview?professionalId=${pro.id}&to=2026-06-10`)).body; assert.deepEqual([pre.baseCents, pre.amountCents], [75000, 45000]);
  assert.equal((await admin.post('/api/payouts', { professionalId: pro.id, to: '2026-06-10', expectedCents: 1 })).status, 409); const po = (await admin.post('/api/payouts', { professionalId: pro.id, to: '2026-06-10', expectedCents: 45000 })).body;
  assert.equal((await admin.get(`/api/payouts/preview?professionalId=${pro.id}&to=2026-06-10`)).body.lines.length, 0, 'não repassa duas vezes');
  // Estorno depois do repasse desconta no próximo.
  await admin.post(`/api/payments/${(await admin.get(`/api/charges/${c2.id}`)).body.payments[0].id}/reverse`, { reason: 'Contestação no cartão' }); assert.equal((await admin.get(`/api/payouts/preview?professionalId=${pro.id}&to=2026-06-10`)).body.amountCents, -15000);
  assert.equal((await ana.get('/api/payouts/mine')).body[0].amountCents, 45000); assert.equal((await ana.get(`/api/payouts/mine/${po.id}/pdf`)).status, 200); assert.equal((await (await s.as('bruno')).get(`/api/payouts/mine/${po.id}/pdf`)).status, 403);
  const exp = (await admin.get('/api/expenses?month=2026-06')).body; assert.equal(exp.length, 1); await admin.post(`/api/expenses/${exp[0].id}/pay`, { method: 'pix', revision: 0 }); await admin.post('/api/expenses', { description: 'Aluguel', category: 'Aluguel e condomínio', amountCents: 200000, dueDate: '2026-06-20', months: 3 });
  const r = (await admin.get('/api/result?month=2026-06')).body; assert.deepEqual([r.inCents, r.outCents, r.toPayCents], [25000, 45000, 200000]); assert.equal(r.months.at(-1).inCents, 25000);
  assert.equal(r.openCents, 25000, 'a consulta estornada voltou a dever');
  assert.ok(people.length);
});

test('recepção vê caixa e a receber; o resto só se o administrador liberar, por partes', async t => {
  const s = await start(); t.after(() => s.app.close()); const desk = await s.as('recepcao'), admin = await s.as('admin'), mgr = await s.as('gestao'), ana = await s.as('ana');
  const closed = ['/api/expenses?month=2026-06', '/api/payouts', '/api/result?month=2026-06', '/api/receita-saude', '/api/cash/history'];
  for (const r of ['/api/cash']) assert.equal((await desk.get(r)).status, 200); for (const r of closed) { assert.equal((await desk.get(r)).status, 403, r); assert.equal((await ana.get(r)).status, 403, r); assert.equal((await mgr.get(r)).status, 200, r); }
  const st = (await admin.get('/api/bootstrap')).body.settings; assert.equal((await desk.put('/api/settings', { ...st, receptionFinance: { result: true } })).status, 403);
  await admin.put('/api/settings', { ...st, receptionFinance: { expenses: true, clinical: true } });
  assert.equal((await desk.get(closed[0])).status, 200); for (const r of closed.slice(1)) assert.equal((await desk.get(r)).status, 403, r);
  assert.ok((await desk.get('/api/session')).body.user.permissions.includes('expenses:use')); assert.equal((await desk.post('/api/records', { patientId: s.data.people[0].id })).status, 403, 'nunca libera prontuário');
  assert.match(JSON.stringify((await admin.get('/api/audit')).body.items.find(a => a.action === 'SETTINGS_UPDATED').detail), /"expenses":true/); assert.equal((await ana.get('/api/cash')).status, 403);
  assert.equal(JSON.stringify((await desk.get('/api/bootstrap')).body.professionals).includes('payoutBp'), false);
});

test('pacote: desconta na sessão, na falta que cobra, e devolve quando desfaz', async t => {
  const now = clock(), s = await start({ now }); t.after(() => s.app.close()); const desk = await s.as('recepcao'), bruno = await s.as('bruno'), p = s.data.people[4].id, pack = async () => (await desk.get(`/api/patients/${p}/packages`)).body[0];
  const made = (await desk.post('/api/packages', { patientId: p, professionalId: s.data.bruno.id, procedureId: s.data.sessao.id, total: 2, priceCents: 32000 })).body; assert.equal((await desk.get(`/api/charges/${made.chargeId}`)).body.amountCents, 32000);
  const day = d => desk.get(`/api/agenda?from=${d}&to=${d}`).then(r => r.body.items.find(a => a.patientId === p)); await attend(bruno, await day('2026-06-10')); assert.equal((await pack()).left, 1); assert.equal((await pack()).renew, true);
  assert.equal((await desk.post('/api/charges/search', { patientId: p })).body.items.length, 1, 'a sessão não gera outra cobrança');
  now.set(2026, 5, 17, 12, 0); await desk.login('recepcao'); let a = await day('2026-06-17'); a = (await desk.post(`/api/appointments/${a.id}/status`, { status: 'no_show', revision: a.revision })).body; assert.equal((await pack()).left, 0);
  await desk.post(`/api/appointments/${a.id}/status`, { status: 'scheduled', revision: a.revision }); assert.equal((await pack()).left, 1);
  a = await day('2026-06-17'); a = (await desk.post(`/api/appointments/${a.id}/status`, { status: 'no_show', revision: a.revision })).body; now.set(2026, 5, 24, 11, 0); await desk.login('recepcao'); a = await day('2026-06-24'); await desk.post(`/api/appointments/${a.id}/status`, { status: 'no_show', revision: a.revision });
  assert.equal((await desk.post('/api/charges/search', { patientId: p })).body.items.filter(c => c.openCents === 18000).length, 1, 'pacote acabou: volta a cobrar');
});

test('orçamento: aprova parte, parcela e acompanha o que foi feito', async t => {
  const s = await start(); t.after(() => s.app.close()); const ana = await s.as('ana'), bruno = await s.as('bruno'), desk = await s.as('recepcao'), p = s.data.people[1].id;
  const q = (await ana.post('/api/quotes', { patientId: p, title: 'Tratamento', items: [{ description: 'Restauração', tooth: '16', surface: 'oclusal', unitCents: 20000 }, { description: 'Limpeza', qty: 2, unitCents: 10000, discountCents: 1000 }, { description: 'Clareamento', unitCents: 80000 }] })).body; assert.equal(q.totalCents, 119000);
  assert.equal((await bruno.get(`/api/quotes/${q.id}`)).status, 403); const d = (await desk.post(`/api/quotes/${q.id}/decide`, { approved: [q.items[0].id, q.items[1].id], installments: 2, revision: q.revision })).body; assert.equal(d.status, 'partial'); assert.equal(d.approvedCents, 39000);
  assert.deepEqual((await desk.post('/api/charges/search', { patientId: p })).body.items.map(c => [c.installment, c.amountCents, c.dueDate]), [['1/2', 19500, '2026-06-10'], ['2/2', 19500, '2026-07-10']]);
  assert.equal((await ana.put(`/api/quotes/${q.id}`, { ...q, revision: d.revision })).status, 400); assert.equal((await ana.post(`/api/quote-items/${q.items[2].id}/done`)).status, 400); assert.ok((await ana.post(`/api/quote-items/${q.items[0].id}/done`)).body.items[0].doneAt); assert.equal((await desk.get(`/api/quotes/${q.id}/pdf`)).body.subarray(0, 4).toString(), '%PDF');
});

test('Receita Saúde: pendência de CPF some ao completar o cadastro e nada sai duas vezes', async t => {
  const s = await start(); t.after(() => s.app.close()); const admin = await s.as('admin'), desk = await s.as('recepcao'), ana = s.data.ana, url = `/api/receita-saude?professionalId=${ana.id}&from=2026-06-01&to=2026-06-30`;
  for (const i of [0, 4, 6]) { const c = (await desk.post('/api/charges', { patientId: s.data.people[i].id, professionalId: ana.id, description: 'Consulta', amountCents: 25000 })).body; await desk.post(`/api/charges/${c.id}/payments`, { method: 'pix', amountCents: 25000, revision: 0 }); }
  let v = (await admin.get(url)).body; assert.equal(v.ready, 0); assert.match(v.rows[0].problems.join(), /CPF do profissional/);
  const pr = (await admin.get('/api/bootstrap')).body.professionals.find(x => x.id === ana.id); assert.equal((await admin.put(`/api/professionals/${ana.id}`, { ...pr, cpf: fakeCpf(777), receitaSaude: true })).status, 200);
  v = (await admin.get(url)).body; assert.equal(v.ready, 2); const child = v.rows.find(r => r.patientId === s.data.people[6].id); assert.notEqual(child.payerCpf, child.patientCpf, 'menor: quem paga é o responsável');
  const one = (await desk.get(`/api/patients/${s.data.people[4].id}`)).body; await desk.put(`/api/patients/${one.id}`, { ...one, cpf: fakeCpf(4242) }); assert.equal((await admin.get(url)).body.ready, 3);
  const e = (await admin.post('/api/receita-saude/export', { professionalId: ana.id, from: '2026-06-01', to: '2026-06-30' })).body; assert.equal(e.lines, 3); assert.equal(e.csv.trim().split('\r\n').length, 3); assert.equal((await admin.get(url)).body.rows.length, 0);
  assert.equal((await admin.post('/api/receita-saude/export', { professionalId: ana.id, from: '2026-06-01', to: '2026-06-30' })).status, 400); await admin.post(`/api/receita-saude/${e.id}/undo`); assert.equal((await admin.get(url)).body.ready, 3);
});

test('nota fiscal: reserva antes de enviar, não duplica e o token não volta', async t => {
  const calls = []; let mode = 'ok'; const fetchImpl = async (url, o) => { calls.push([o.method, url, o.body]); if (mode === 'down') throw new Error('sem rede'); return new Response(JSON.stringify(o.method === 'POST' ? { status: 'processando_autorizacao' } : { status: 'autorizado', numero: '15', url: 'https://nota.exemplo/15' }), { status: 200, headers: { 'content-type': 'application/json' } }); };
  const s = await start({ fetchImpl }); t.after(() => s.app.close()); const admin = await s.as('admin'), desk = await s.as('recepcao'); const c = (await desk.post('/api/charges', { patientId: s.data.people[0].id, description: 'Consulta', amountCents: 25000 })).body;
  assert.match((await admin.post(`/api/charges/${c.id}/invoice`)).body.message, /Configure/); const st = (await admin.get('/api/bootstrap')).body.settings; await admin.put('/api/settings', { ...st, cnpj: '11.222.333/0001-81' });
  const f = await admin.put('/api/fiscal', { token: 'token-secreto-123', environment: 'homologation', cityCode: '3543402', simples: '1', nationalCode: '040101', nbs: '', issRate: '2', issKind: '1', service: 'Consulta' }); assert.equal(f.status, 200, JSON.stringify(f.body)); assert.ok(!JSON.stringify((await admin.get('/api/fiscal')).body).includes('token-secreto'));
  assert.match((await admin.post(`/api/charges/${c.id}/invoice`)).body.message, /depois de receber/); await desk.post(`/api/charges/${c.id}/payments`, { method: 'pix', amountCents: 25000, revision: 0 }); assert.equal((await desk.post(`/api/charges/${c.id}/invoice`)).status, 403);
  mode = 'down'; let i = (await admin.post(`/api/charges/${c.id}/invoice`)).body; assert.equal(i.status, 'processing'); assert.equal((await admin.post(`/api/charges/${c.id}/invoice`)).status, 409); mode = 'ok'; i = (await admin.post(`/api/invoices/${i.id}/refresh`)).body; assert.deepEqual([i.status, i.number], ['issued', '15']);
  assert.match(calls[0][1], /^https:\/\/homologacao\.focusnfe/); assert.equal(JSON.parse(calls[0][2]).valor_servico, 250); assert.ok(!fs.readFileSync(`${s.dir}/clinic.db`).includes('token-secreto'));
});

test('estoque: baixa no atendimento uma vez só, alerta e validade', async t => {
  const s = await start(); t.after(() => s.app.close()); const admin = await s.as('admin'), ana = await s.as('ana'), desk = await s.as('recepcao');
  const g = (await desk.post('/api/stock', { name: 'Luva', unit: 'par', min: 2, initial: 3 })).body; await desk.post(`/api/stock/${g.id}/move`, { kind: 'in', qty: 1.5, lot: 'A1', expiresOn: '2026-06-20' }); await admin.put(`/api/procedures/${s.data.consulta.id}/materials`, { items: [{ itemId: g.id, qty: 2.5 }] });
  const a = (await ana.get('/api/agenda?from=2026-06-10&to=2026-06-10')).body.items; await attend(ana, a[0]); let x = (await desk.get('/api/stock')).body[0]; assert.equal(x.balance, 2); assert.deepEqual(x.alerts, ['low', 'expiring']); await attend(ana, a[1]); x = (await desk.get('/api/stock')).body[0]; assert.equal(x.balance, -0.5); assert.deepEqual(x.alerts, ['negative']);
  assert.equal((await desk.post(`/api/stock/${g.id}/move`, { kind: 'out', qty: 1, reason: 'x' })).status, 400); assert.equal((await desk.post(`/api/stock/${g.id}/move`, { kind: 'adjust', qty: 10, reason: 'Contagem' })).body.balance, 10); assert.equal((await desk.get(`/api/stock/${g.id}/history`)).body.length, 5); assert.throws(() => s.app.ctx.db.prepare('DELETE FROM stock_move').run(), /ajuste/);
  assert.equal((await client(s.url).get('/api/stock')).status, 401);
});
