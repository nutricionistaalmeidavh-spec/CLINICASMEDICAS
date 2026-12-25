import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { client, clock, cmd, start } from './helpers.mjs';

test('primeiro acesso: cria o administrador uma única vez e recusa senha fraca', async t => {
  const s = await start({ withSeed: false }); t.after(() => s.app.close());
  const c = client(s.url);
  assert.equal((await c.get('/api/session')).body.needsSetup, true);
  assert.equal((await c.post('/api/setup', { clinicName: 'X', username: 'dono', displayName: 'Dono', password: '123' })).status, 400);
  assert.equal((await c.get('/api/session')).body.needsSetup, true);
  assert.equal((await c.post('/api/setup', { clinicName: 'Clínica X', username: 'dono', displayName: 'Dono', password: 'uma-senha-longa' })).status, 201);
  assert.equal((await c.get('/api/session')).body.user.role, 'admin');
  assert.equal((await client(s.url).post('/api/setup', { clinicName: 'Y', username: 'invasor', displayName: 'I', password: 'uma-senha-longa' })).status, 403);
});

test('perfis: o servidor recusa o que a tela esconde', async t => {
  const s = await start(); t.after(() => s.app.close());
  const desk = await s.as('recepcao'), mgr = await s.as('gestao'), ana = await s.as('ana'), bruno = await s.as('bruno'), anon = client(s.url), p = s.data.people[0].id;
  assert.equal((await anon.get('/api/agenda?from=2026-06-10&to=2026-06-10')).status, 401);
  const rec = (await ana.get(`/api/patients/${p}/timeline`)).body.items.find(i => i.type === 'record');
  assert.match(rec.record.data.subjective, /dor de cabeça/);
  for (const c of [desk, mgr, bruno]) {
    assert.equal((await c.get(`/api/records/${rec.id}`)).status, 403);
    assert.equal((await c.get(`/api/records/${rec.id}/pdf`)).status, 403);
    const tl = (await c.get(`/api/patients/${p}/timeline`)).body;
    assert.ok(!JSON.stringify(tl).includes('dor de cabeça'));
  }
  const seenByDesk = (await desk.get(`/api/patients/${p}`)).body;
  assert.equal(seenByDesk.clinical, undefined);
  assert.equal((await ana.get(`/api/patients/${p}`)).body.clinical.allergies, 'Dipirona (fictício)');
  assert.equal((await desk.put(`/api/patients/${p}`, { name: 'Marina Teste Alves', revision: seenByDesk.revision, clinical: { allergies: 'x' } })).status, 403);
  assert.equal((await desk.post('/api/records', { patientId: p })).status, 403);
  assert.equal((await desk.get('/api/audit')).status, 403);
  assert.equal((await mgr.post('/api/appointments', {})).status, 403);
  assert.equal((await ana.post('/api/operators', {})).status, 403);
  // Profissional só vê e só mexe na própria agenda.
  const day = (await ana.get('/api/agenda?from=2026-06-10&to=2026-06-10')).body.items;
  assert.ok(day.length > 0 && day.every(a => a.professionalId === s.data.ana.id));
  const other = (await desk.get('/api/agenda?from=2026-06-10&to=2026-06-10')).body.items.find(a => a.professionalId === s.data.bruno.id);
  assert.equal((await ana.get(`/api/appointments/${other.id}`)).status, 403);
  assert.equal((await ana.post(`/api/appointments/${other.id}/status`, { status: 'arrived', revision: 0 })).status, 403);
  assert.equal((await ana.post('/api/appointments', { patientId: p, professionalId: s.data.bruno.id, date: '2026-06-11', start: '09:00' })).status, 403);
});

test('compartilhamento: só para quem atende o paciente e nunca psicologia', async t => {
  const s = await start(); t.after(() => s.app.close());
  const admin = await s.as('admin'), ana = await s.as('ana'), bruno = await s.as('bruno'), p = s.data.people[0].id;
  const st = (await admin.get('/api/bootstrap')).body.settings;
  assert.equal((await admin.put('/api/settings', { ...st, shareRecords: true })).status, 200);
  assert.equal((await bruno.get(`/api/patients/${p}/timeline`)).body.items.length, 0, 'Bruno ainda não atende este paciente');
  await bruno.post('/api/appointments', { patientId: p, professionalId: s.data.bruno.id, date: '2026-06-11', start: '09:00' });
  assert.ok((await bruno.get(`/api/patients/${p}/timeline`)).body.items.some(i => i.type === 'record'));
  const r = (await bruno.post('/api/records', { patientId: p })).body;
  assert.equal((await bruno.post(`/api/records/${r.id}/finalize`, { revision: 0, data: { evolution: 'segredo da sessão' } })).status, 200);
  // O resumo ao lado do registro lista títulos, sem conteúdo e sem contar como leitura.
  const reads = () => s.app.ctx.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='RECORDS_READ'").get().n, before = reads();
  const brief = (await bruno.get(`/api/patients/${p}/timeline?resumo=1`)).body.items.filter(x => x.type === 'record');
  assert.ok(brief.length && brief.every(x => !('record' in x))); assert.equal(reads(), before);
  const seen = (await ana.get(`/api/patients/${p}/timeline`)).body;
  assert.ok(!JSON.stringify(seen).includes('segredo')); assert.equal(seen.hidden, 1);
  assert.equal((await ana.get(`/api/records/${r.id}`)).status, 403);
});

test('registro: rascunho, revisão, finalização imutável, adendo e conteúdo cifrado no disco', async t => {
  const s = await start(); t.after(() => s.app.close());
  const ana = await s.as('ana'), desk = await s.as('recepcao'), a = (await ana.get('/api/agenda?from=2026-06-10&to=2026-06-10')).body.items[0];
  await desk.post(`/api/appointments/${a.id}/status`, { status: 'arrived', revision: 0 });
  assert.equal((await ana.post(`/api/appointments/${a.id}/status`, { status: 'in_service', revision: 1 })).status, 200);
  const r = (await ana.post('/api/records', { appointmentId: a.id })).body;
  assert.equal((await ana.post('/api/records', { appointmentId: a.id })).body.id, r.id, 'reabrir não duplica');
  assert.equal((await ana.put(`/api/records/${r.id}`, { revision: 0, data: { subjective: 'palavra-secreta-xyz' } })).body.revision, 1);
  assert.equal((await ana.put(`/api/records/${r.id}`, { revision: 0, data: { subjective: 'outra janela' } })).status, 409);
  assert.equal((await ana.post(`/api/records/${r.id}/finalize`, { revision: 1, data: {} })).status, 400);
  assert.equal((await ana.post(`/api/records/${r.id}/finalize`, { revision: 1 })).body.status, 'final');
  assert.equal((await ana.get(`/api/appointments/${a.id}`)).body.status, 'done');
  assert.equal((await ana.put(`/api/records/${r.id}`, { revision: 2, data: { subjective: 'x' } })).status, 409);
  assert.equal((await ana.del(`/api/records/${r.id}`)).status, 409);
  const db = s.app.ctx.db;
  assert.throws(() => db.prepare('UPDATE record SET data_sealed=? WHERE id=?').run('v1:', r.id), /não pode ser alterado/);
  assert.throws(() => db.prepare('DELETE FROM record WHERE id=?').run(r.id), /não pode ser excluído/);
  const add = await ana.post(`/api/records/${r.id}/addenda`, { reason: 'Correção', text: 'Dose certa' });
  assert.equal(add.body.addenda[0].text, 'Dose certa'); assert.equal(add.body.data.subjective, 'palavra-secreta-xyz');
  assert.throws(() => db.prepare('DELETE FROM addendum').run(), /não pode ser excluído/);
  assert.throws(() => db.prepare('UPDATE audit_log SET action=?').run('x'), /auditoria/);
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  for (const f of ['clinic.db', 'clinic.db-wal']) { const x = path.join(s.dir, f); if (fs.existsSync(x)) assert.ok(!fs.readFileSync(x).includes('palavra-secreta-xyz'), `texto clínico em claro em ${f}`); }
  const pdf = await ana.get(`/api/records/${r.id}/pdf`); assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
});

test('agenda: conflito, encaixe, bloqueio, jornada, série e escopos', async t => {
  const s = await start(); t.after(() => s.app.close());
  const desk = await s.as('recepcao'), { ana, bruno, r1, people } = s.data, base = { patientId: people[5].id, professionalId: ana.id, date: '2026-06-10', durationMin: 30 };
  const hit = await desk.post('/api/appointments', { ...base, start: '08:45' });
  assert.equal(hit.status, 409); assert.equal(hit.body.code, 'SLOT_TAKEN'); assert.equal(hit.body.details.conflicts[0].problems[0].kind, 'professional');
  assert.equal((await desk.post('/api/appointments', { ...base, start: '08:45', onConflict: 'overbook' })).body.overbooked, true);
  assert.equal((await desk.post('/api/appointments', { ...base, start: '16:30' })).body.details.conflicts[0].problems[0].kind, 'block');
  assert.equal((await desk.post('/api/appointments', { ...base, start: '19:00' })).body.details.conflicts[0].problems[0].kind, 'hours');
  assert.equal((await desk.post('/api/appointments', { ...base, professionalId: s.data.clara.id, roomId: r1.id, start: '08:30' })).body.details.conflicts[0].problems[0].kind, 'room');
  assert.equal((await desk.post('/api/appointments', { ...base, start: '11:00' })).status, 201, 'encostar no fim do outro não é conflito');
  // Série de 8: mexer em "este e os próximos" não toca no que veio antes.
  const all = async () => (await desk.get(`/api/agenda?from=2026-06-10&to=2026-07-20&professionalId=${bruno.id}`)).body.items.filter(a => a.seriesId);
  const before = await all(); assert.equal(before.length, 6);
  const third = before[2], moved = await desk.patch(`/api/appointments/${third.id}`, { revision: third.revision, scope: 'following', start: '11:00', date: '2026-06-25' });
  assert.equal(moved.body.changed, 6);
  const after = await all(); assert.deepEqual(after.slice(0, 2).map(a => a.start), ['10:00', '10:00']); assert.equal(after[2].date, '2026-06-25'); assert.equal(after[3].date, '2026-07-02');
  assert.equal((await desk.patch(`/api/appointments/${third.id}`, { revision: 0, start: '12:00' })).status, 409, 'revisão velha');
  const cancel = await desk.post(`/api/appointments/${after[3].id}/status`, { status: 'cancelled', scope: 'following', reason: 'Alta', revision: after[3].revision });
  assert.equal(cancel.body.changed, 5);
  assert.equal((await all()).filter(a => a.status !== 'cancelled').length, 3);
  const month = await desk.post('/api/appointments', { ...base, date: '2026-08-31', start: '09:00', repeat: { freq: 'month', interval: 1, count: 3 } });
  assert.equal(month.body.created, 3);
});

test('falta, retorno e fila de espera', async t => {
  const now = clock(), s = await start({ now }); t.after(() => s.app.close());
  const desk = await s.as('recepcao'), { ana, bruno, people } = s.data;
  const list = (await desk.get('/api/agenda?from=2026-06-10&to=2026-06-10')).body.items, session = list.find(a => a.professionalId === bruno.id && a.start === '10:00'), visit = list.find(a => a.professionalId === ana.id && a.start === '08:30');
  assert.equal((await desk.post(`/api/appointments/${session.id}/status`, { status: 'no_show', revision: 0 })).status, 400, 'ainda não deu a hora');
  assert.equal((await desk.post(`/api/appointments/${visit.id}/status`, { status: 'no_show', revision: 0 })).body.charge, false, 'Ana não cobra falta');
  now.set(2026, 5, 10, 10, 30);
  assert.equal((await desk.post(`/api/appointments/${session.id}/status`, { status: 'no_show', revision: 0 })).body.charge, true, 'Bruno cobra falta');
  const ret = await desk.post('/api/appointments', { patientId: people[0].id, professionalId: ana.id, date: '2026-06-12', start: '09:00', kind: 'return', priceCents: 9999 });
  assert.equal(ret.status, 201); assert.equal(ret.body.priceCents, 0);
  assert.equal((await desk.post('/api/appointments', { patientId: people[0].id, professionalId: ana.id, date: '2026-07-20', start: '09:00', kind: 'return' })).body.code, 'RETURN_EXPIRED');
  const wait = (await desk.get('/api/waitlist')).body[0];
  assert.equal((await desk.post('/api/waitlist', { patientId: wait.patientId, professionalId: wait.professionalId })).status, 409);
  assert.equal((await desk.post('/api/appointments', { patientId: wait.patientId, professionalId: ana.id, date: '2026-06-12', start: '10:00', waitlistId: wait.id })).status, 201);
  assert.equal((await desk.get('/api/waitlist')).body.length, 0);
});

test('pacientes: responsável, pagador, CPF, busca e importação com prévia', async t => {
  const s = await start(); t.after(() => s.app.close());
  const desk = await s.as('recepcao'), admin = await s.as('admin');
  assert.equal((await desk.post('/api/patients', { name: 'Criança', birthDate: '2020-01-01' })).status, 400);
  assert.equal((await desk.post('/api/patients', { name: 'Fulano', cpf: '11111111111' })).status, 400);
  assert.equal((await desk.post('/api/patients', { name: 'Fulano', cpf: s.data.people[0].cpf })).body.code, 'CPF_EXISTS');
  assert.equal((await desk.post('/api/patients/search', { q: 'livia rocha' })).body.items[0].name, 'Lívia Fictícia Rocha');
  const csv = Buffer.from('Nome;CPF;Data de Nascimento;Celular\nNovo Um;;01/02/1990;1690000\nMarina Teste Alves;;12/04/1988;\n;;;\nRuim;123;;\nJosé da Conceição;;31/02/1990;\n', 'latin1').toString('base64');
  const file = { fileName: 'lista.csv', contentBase64: csv }, pre = (await admin.post('/api/patients/import/preview', file)).body;
  assert.deepEqual([pre.ok, pre.duplicates, pre.errors], [1, 1, 3]);
  assert.equal((await desk.post('/api/patients/import', file)).status, 403);
  assert.equal((await admin.post('/api/patients/import', file)).body.inserted, 1);
  assert.equal((await admin.post('/api/patients/import', file)).body.inserted, 0, 'importar de novo não duplica');
});

test('comando repetido não grava duas vezes e três aparelhos gravam juntos sem perder nada', async t => {
  const s = await start(); t.after(() => s.app.close());
  const desk = await s.as('recepcao'), id = cmd(), body = { commandId: id, name: 'Clique Duplo' };
  const [a, b] = await Promise.all([desk.call('POST', '/api/patients', body), desk.call('POST', '/api/patients', body)]);
  assert.equal(a.body.id, b.body.id);
  assert.equal((await desk.call('POST', '/api/patients', { ...body, name: 'Outro' })).status, 409);
  const people = await Promise.all(['recepcao', 'admin', 'ana'].map(u => s.as(u)));
  const all = await Promise.all(people.flatMap((c, k) => Array.from({ length: 40 }, (_, i) => c.post('/api/patients', { name: `Carga ${k}-${i}` }))));
  assert.ok(all.every(r => r.status === 201));
  assert.equal((await desk.post('/api/patients/search', { q: 'carga', limit: 1 })).body.total, 120);
  // Dois aparelhos disputando o mesmo horário: só um leva.
  const slot = { professionalId: s.data.clara.id, date: '2026-06-15', start: '10:00' };
  const race = await Promise.all(people.slice(0, 2).map((c, i) => c.post('/api/appointments', { ...slot, patientId: s.data.people[i].id })));
  assert.deepEqual(race.map(r => r.status).sort(), [201, 409]);
});

test('acesso emergencial: senha, motivo, prazo e aviso ao profissional', async t => {
  const now = clock(), s = await start({ now }); t.after(() => s.app.close());
  const admin = await s.as('admin'), ana = await s.as('ana'), desk = await s.as('recepcao'), p = s.data.people[0].id;
  assert.equal((await admin.get(`/api/patients/${p}/timeline`)).body.items.filter(i => i.type === 'record').length, 0);
  assert.equal((await desk.post(`/api/patients/${p}/emergency`, { password: 'demonstracao', reason: 'motivo comprido aqui' })).status, 403);
  assert.equal((await admin.post(`/api/patients/${p}/emergency`, { password: 'errada', reason: 'motivo comprido aqui' })).status, 401);
  assert.equal((await admin.post(`/api/patients/${p}/emergency`, { password: 'demonstracao', reason: 'curto' })).status, 400);
  assert.equal((await admin.post(`/api/patients/${p}/emergency`, { password: 'demonstracao', reason: 'Paciente em urgência, médica ausente' })).status, 201);
  assert.equal((await admin.get(`/api/patients/${p}/timeline`)).body.items.filter(i => i.type === 'record').length, 1);
  const note = (await ana.get('/api/notices')).body; assert.equal(note.length, 1); assert.match(note[0].reason, /urgência/);
  now.set(2026, 5, 10, 10, 5);
  assert.equal((await admin.get(`/api/patients/${p}/timeline`)).body.items.filter(i => i.type === 'record').length, 0, 'venceu em uma hora');
});

test('anexos e documentos: tipo conferido, cifrados, só para quem pode', async t => {
  const s = await start(); t.after(() => s.app.close());
  const ana = await s.as('ana'), desk = await s.as('recepcao'), p = s.data.people[0].id, pdf = Buffer.from('%PDF-1.4 conteúdo-do-laudo-fictício');
  const up = (c, name, raw) => c.call('POST', `/api/patients/${p}/attachments`, null, { raw, headers: { 'x-file-name': encodeURIComponent(name), 'x-file-category': 'Laudo' } });
  assert.equal((await up(ana, 'laudo.exe', pdf)).status, 400); assert.equal((await up(ana, 'laudo.png', pdf)).status, 400); assert.equal((await up(desk, 'laudo.pdf', pdf)).status, 403);
  const f = await up(ana, 'laudo ção.pdf', pdf); assert.equal(f.status, 201);
  const got = await ana.get(`/api/attachments/${f.body.id}/file`); assert.deepEqual(got.body, pdf); assert.match(got.headers['content-disposition'], /laudo%20%C3%A7%C3%A3o\.pdf/);
  assert.equal((await desk.get(`/api/attachments/${f.body.id}/file`)).status, 403);
  assert.ok(!fs.readFileSync(path.join(s.dir, 'files', f.body.id)).includes('laudo'));
  await ana.post(`/api/attachments/${f.body.id}/hide`, { reason: 'Arquivo trocado' });
  assert.ok(fs.existsSync(path.join(s.dir, 'files', f.body.id)), 'a guarda continua');
  const model = (await ana.get('/api/document-templates')).body[0], pre = (await ana.post('/api/documents/preview', { templateId: model.id, patientId: p })).body;
  assert.match(pre.body, /Marina Teste Alves/); assert.ok(!/\{/.test(pre.body));
  const d = (await ana.post('/api/documents', { patientId: p, title: pre.title, body: pre.body })).body;
  assert.equal((await ana.get(`/api/documents/${d.id}/pdf`)).body.subarray(0, 4).toString(), '%PDF'); assert.equal((await desk.get(`/api/documents/${d.id}/pdf`)).status, 403);
});

test('senha: bloqueio por tentativas, troca obrigatória e queda das outras sessões', async t => {
  const now = clock(), s = await start({ now }); t.after(() => s.app.close());
  const admin = await s.as('admin'), desk = await s.as('recepcao'), id = s.data.users.recepcao.id;
  for (let i = 0; i < 5; i += 1) await assert.rejects(client(s.url).login('gestao', 'errada'), /401/);
  await assert.rejects(client(s.url).login('gestao'), /429/);
  now.set(2026, 5, 10, 9, 2); await client(s.url).login('gestao');
  await admin.patch(`/api/operators/${id}`, { password: 'provisoria-123' });
  assert.equal((await desk.get('/api/bootstrap')).status, 401);
  const again = await client(s.url).login('recepcao', 'provisoria-123');
  assert.equal((await again.get('/api/bootstrap')).body.code, 'PASSWORD_CHANGE');
  assert.equal((await again.post('/api/password', { current: 'provisoria-123', next: 'definitiva-456' })).status, 200);
  assert.equal((await again.get('/api/bootstrap')).status, 200);
  assert.equal((await admin.patch(`/api/operators/${s.data.users.admin.id}`, { enabled: false })).status, 400);
});

test('origem estranha e endereço falso são recusados', async t => {
  const s = await start(); t.after(() => s.app.close());
  const c = await s.as('admin');
  assert.equal((await c.call('POST', '/api/patients', { commandId: cmd(), name: 'X' }, { headers: { origin: 'https://site.exemplo' } })).status, 403);
  assert.equal((await c.call('GET', '/api/session', null, { headers: { host: 'site.exemplo:80' } })).status, 403);
  assert.equal((await c.get('/../../package.json')).headers['content-type']?.includes('json') ?? false, false);
});
