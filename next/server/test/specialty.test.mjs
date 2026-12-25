import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, start } from './helpers.mjs';
import { TEMPLATES, cleanRecordData, fieldText, region, template, templatesFor, trendValues } from '../../domain/record-templates.mjs';
import { PROFESSIONS } from '../../domain/people.mjs';

test('fichas: toda profissão tem a sua, e cada campo aceita o certo e recusa o errado', () => {
  for (const p of PROFESSIONS) { assert.ok(templatesFor(p.id).some(t => t.id === p.template), p.id); assert.ok(templatesFor(p.id).length >= 1); }
  for (const t of TEMPLATES) { assert.ok(t.required.every(id => t.fields.some(f => f.id === id)), t.id); assert.equal(new Set(t.fields.map(f => f.id)).size, t.fields.length, t.id); }
  const f = template('fis-avaliacao'), ok = cleanRecordData(f, { pain: '7', rom: { 'Joelho: flexão': { Direito: '90', Esquerdo: 135 } }, map: [{ side: 'front', kind: 'Dor', x: 40.04, y: 73 }], force: { 'Joelho: extensores': { Direito: '' } } });
  assert.deepEqual(ok, { pain: 7, rom: { 'Joelho: flexão': { Direito: 90, Esquerdo: 135 } }, map: [{ side: 'front', kind: 'Dor', x: 40, y: 73 }] });
  assert.equal(fieldText(f.fields.find(x => x.id === 'rom'), ok.rom), 'Joelho: flexão: direito 90, esquerdo 135'); assert.equal(fieldText(f.fields.find(x => x.id === 'map'), ok.map), 'Dor: frente (joelho direito)'); assert.equal(region({ side: 'back', x: 40, y: 73 }), 'joelho esquerdo');
  for (const bad of [{ pain: 11 }, { pain: 1.5 }, { rom: { X: { Direito: 1 } } }, { force: { 'Joelho: extensores': { Direito: 6 } } }, { map: [{ side: 'x', kind: 'Dor', x: 1, y: 1 }] }]) assert.throws(() => cleanRecordData(f, bad), JSON.stringify(bad));
  assert.deepEqual(trendValues({ bloodPressure: '12x8', weight: 70, height: 1.7 }), { weight: 70, bmi: 24.2, systolic: 120, diastolic: 80 });
});
test('material restrito de psicologia: nem colega, nem compartilhamento, nem emergência', async t => {
  const s = await start(); t.after(() => s.app.close()); const bruno = await s.as('bruno'), admin = await s.as('admin'), ana = await s.as('ana'), p = s.data.people[4].id;
  const st = (await admin.get('/api/bootstrap')).body.settings; await admin.put('/api/settings', { ...st, shareRecords: true });
  const r = (await bruno.post('/api/records', { patientId: p, template: 'psi-restrito' })).body, n = (await bruno.post('/api/records', { patientId: p })).body; assert.equal(r.restricted, true);
  await bruno.post(`/api/records/${r.id}/finalize`, { revision: 0, data: { evolution: 'folha de resposta' } }); await bruno.post(`/api/records/${n.id}/finalize`, { revision: 0, data: { evolution: 'sessão comum' } });
  await ana.post('/api/appointments', { patientId: p, professionalId: s.data.ana.id, date: '2026-06-11', start: '15:00' }); assert.equal((await ana.get(`/api/records/${r.id}`)).status, 403);
  await admin.post(`/api/patients/${p}/emergency`, { password: 'demonstracao', reason: 'Urgência com o paciente internado' }); assert.equal((await admin.get(`/api/records/${r.id}`)).status, 403); assert.equal((await admin.get(`/api/records/${n.id}`)).status, 200); const tl = (await admin.get(`/api/patients/${p}/timeline`)).body; assert.ok(!JSON.stringify(tl).includes('folha de resposta')); assert.equal(tl.hidden, 1); assert.equal((await bruno.get(`/api/records/${r.id}`)).status, 200);
});
test('trocar de ficha só com o rascunho vazio', async t => {
  const s = await start(); t.after(() => s.app.close()); const ana = await s.as('ana'), r = (await ana.post('/api/records', { patientId: s.data.people[0].id })).body;
  assert.equal((await ana.put(`/api/records/${r.id}`, { revision: 0, template: 'fis-avaliacao', data: {} })).status, 400, 'ficha de outra profissão'); assert.equal((await ana.put(`/api/records/${r.id}`, { revision: 0, template: 'med-anamnese', data: {} })).status, 200); await ana.put(`/api/records/${r.id}`, { revision: 1, data: { history: 'asma' } }); assert.equal((await ana.put(`/api/records/${r.id}`, { revision: 2, template: 'soap', data: {} })).status, 400); assert.equal((await ana.get(`/api/records/${r.id}`)).body.data.history, 'asma');
});
test('exames, curva e odontograma: só para quem atende', async t => {
  const s = await start(); t.after(() => s.app.close()); const ana = await s.as('ana'), desk = await s.as('recepcao'), p = s.data.people[0].id;
  for (const [d, v] of [['2026-03-01', 110], ['2026-06-01', '98,5']]) assert.equal((await ana.post(`/api/patients/${p}/exams`, { collectedOn: d, lab: 'Lab', results: [{ marker: 'Glicose', value: v, unit: 'mg/dL', min: 70, max: 99 }] })).status, 201);
  const l = (await ana.get(`/api/patients/${p}/exams`)).body; assert.deepEqual(l.map(e => e.results[0].level), ['normal', 'high']); assert.equal((await desk.get(`/api/patients/${p}/exams`)).body.length, 0); assert.equal((await ana.get('/api/alerts')).body.find(a => /revisar/.test(a.label)).count, 2); await ana.post(`/api/exams/${l[0].id}/review`, { revision: 0 });
  const tr = (await ana.get(`/api/patients/${p}/trends`)).body; assert.deepEqual(tr.find(x => x.label === 'Glicose (mg/dL)').points.map(x => x.value), [110, 98.5]); assert.equal((await desk.get(`/api/patients/${p}/trends`)).body.length, 0);
  const m = (await ana.post(`/api/patients/${p}/teeth`, { tooth: '16', condition: 'carie', surfaces: ['o', 'mesial'] })).body; assert.equal((await ana.post(`/api/patients/${p}/teeth`, { tooth: '19', condition: 'carie' })).status, 400); assert.equal((await ana.post(`/api/patients/${p}/teeth`, { tooth: '18-SN1', condition: 'observacao' })).status, 201); assert.deepEqual((await ana.get(`/api/patients/${p}/teeth`)).body[0].surfaces, ['oclusal', 'mesial']); assert.equal((await desk.get(`/api/patients/${p}/teeth`)).body.length, 0);
  await ana.post(`/api/teeth/${m.id}/resolve`, { reason: 'Restaurado' }); assert.throws(() => s.app.ctx.db.prepare('UPDATE dental_mark SET data_sealed=?').run('x'), /odontograma/); assert.throws(() => s.app.ctx.db.prepare('DELETE FROM dental_mark').run(), /odontograma/);
});
test('exame de colega: fechado por padrão, e com compartilhamento a leitura fica na auditoria', async t => {
  const s = await start(); t.after(() => s.app.close()); const ana = await s.as('ana'), admin = await s.as('admin'), bruno = await s.as('bruno'), p = s.data.people[0].id, n = () => s.app.ctx.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='RECORDS_READ'").get().n; await ana.post(`/api/patients/${p}/exams`, { collectedOn: '2026-06-01', results: [{ marker: 'TSH', value: 2 }] }); await bruno.post('/api/appointments', { patientId: p, professionalId: s.data.bruno.id, date: '2026-06-11', start: '15:00' });
  assert.equal((await bruno.get(`/api/patients/${p}/exams`)).body.length, 0); assert.equal(n(), 0); await admin.put('/api/settings', { ...(await admin.get('/api/bootstrap')).body.settings, shareRecords: true }); assert.equal((await bruno.get(`/api/patients/${p}/exams`)).body.length, 1); assert.equal(n(), 1);
});
test('contatos: sugere uma vez, registra e não repete; relatório conta certo', async t => {
  const now = clock(new Date(2026, 5, 10, 9, 0)), s = await start({ now }); t.after(() => s.app.close()); const desk = await s.as('recepcao'), admin = await s.as('admin'), p = s.data.people[1];
  const c = (await desk.post('/api/charges', { patientId: p.id, description: 'Consulta', amountCents: 5000, dueDate: '2026-06-01' })).body; assert.ok(c.id); let l = (await desk.get('/api/contacts')).body.suggested, x = l.find(k => k.kind === 'payment'); assert.match(x.detail, /R\$\s50,00/); assert.match(x.message, /Caio/); assert.equal(x.wa, '5516900000011');
  await desk.post('/api/contacts', { patientId: p.id, kind: 'payment', outcome: 'Vai pagar sexta', nextOn: '2026-06-12' }); l = (await desk.get('/api/contacts')).body; assert.ok(!l.suggested.some(k => k.kind === 'payment')); assert.equal(l.planned[0].dueOn, '2026-06-12'); await desk.post('/api/contacts', { id: l.planned[0].id, patientId: p.id, kind: 'payment', outcome: 'Pagou' }); assert.equal((await desk.get('/api/contacts')).body.planned.length, 0); assert.equal((await (await s.as('ana')).get('/api/contacts')).status, 403);
  const r = (await admin.get('/api/reports?from=2026-05-01&to=2026-06-30')).body; assert.equal(r.done, 1); assert.equal(r.newPatients, 10); assert.equal((await desk.get('/api/reports?from=2026-05-01&to=2026-06-30')).status, 403);
});
