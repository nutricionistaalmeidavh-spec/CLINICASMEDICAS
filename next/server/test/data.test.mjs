import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { client, start, tmp } from './helpers.mjs';
import { createApp } from '../src/server.mjs';

test('backup: volta tudo em outro computador, com a senha certa', async t => {
  const a = await start(), ana = await a.as('ana'), admin = await a.as('admin'), p = a.data.people[0].id;
  const file = Buffer.concat([Buffer.from('%PDF-'), crypto.randomBytes(700_000)]);
  const up = await ana.call('POST', `/api/patients/${p}/attachments`, null, { raw: file, headers: { 'x-file-name': 'exame.pdf' } });
  assert.equal((await admin.post('/api/backups', { password: 'curta' })).status, 400);
  const made = (await admin.post('/api/backups', { password: 'senha-do-backup' })).body, bytes = (await admin.get(`/api/backups/${made.fileName}`)).body;
  assert.ok(!bytes.includes('Marina')); await a.app.close();
  // Outro computador, com outra chave.
  const b = await start({ withSeed: false }), c = client(b.url);
  await c.post('/api/setup', { clinicName: 'Nova', username: 'dono', displayName: 'Dono', password: 'uma-senha-longa' });
  const name = (await c.call('POST', '/api/backups/upload', null, { raw: bytes })).body.fileName;
  const restore = (pw, f = name) => c.post('/api/backups/restore', { fileName: f, password: pw, adminPassword: 'uma-senha-longa' });
  assert.equal((await restore('senha-errada')).status, 400); assert.ok(!fs.existsSync(path.join(b.dir, 'restore-ready')));
  const bent = Buffer.from(bytes); bent[bent.length >> 1] ^= 1;
  assert.equal((await restore('senha-do-backup', (await c.call('POST', '/api/backups/upload', null, { raw: bent })).body.fileName)).status, 400);
  assert.equal((await restore('senha-do-backup')).status, 200); await b.app.close();
  const again = await start({ dir: b.dir, withSeed: false }); t.after(() => again.app.close());
  const who = await again.as('ana');
  assert.match((await who.get(`/api/patients/${p}/timeline`)).body.items.find(i => i.type === 'record').record.data.subjective, /dor de cabeça/);
  assert.deepEqual((await who.get(`/api/attachments/${up.body.id}/file`)).body, file);
  assert.ok(fs.readdirSync(b.dir).some(f => f.startsWith('antes-da-restauracao-')), 'os dados trocados continuam guardados');
});

test('chave do cofre perdida não é recriada por cima dos dados', async () => {
  const s = await start(); await s.app.close(); fs.rmSync(path.join(s.dir, 'vault.key'));
  await assert.rejects(createApp({ dataDir: s.dir }), /chave do cofre/);
  assert.ok(!fs.existsSync(path.join(s.dir, 'vault.key')));
});

test('Wi-Fi: HTTPS, pareamento de uso único e aparelho revogado', async t => {
  const s = await start(); t.after(() => s.app.close());
  const admin = await s.as('admin'), st = (await admin.get('/api/bootstrap')).body.settings;
  assert.equal((await admin.get('/api/lan')).body.running, false);
  await admin.put('/api/settings', { ...st, lanEnabled: true });
  const lan = (await admin.get('/api/lan')).body; assert.equal(lan.running, true);
  const phone = client(`https://127.0.0.1:${lan.port}`);
  assert.deepEqual((await phone.get('/api/session')).body, { paired: false, remote: false });
  assert.equal((await phone.call('POST', '/api/login', { username: 'recepcao', password: 'demonstracao' })).body.code, 'NOT_PAIRED');
  const ctx = { ...s.app.ctx, user: s.data.users.admin }, { code } = s.app.pairing.start(ctx);
  assert.equal((await phone.post('/api/pair', { code: 'ERRADO22', name: 'Celular' })).status, 403);
  assert.equal((await phone.post('/api/pair', { code, name: 'Celular da recepção' })).status, 201);
  assert.equal((await client(`https://127.0.0.1:${lan.port}`).post('/api/pair', { code, name: 'Outro' })).status, 403, 'código não serve duas vezes');
  await phone.login('recepcao'); assert.equal((await phone.get('/api/bootstrap')).status, 200);
  const adminPhone = client(`https://127.0.0.1:${lan.port}`); adminPhone.jar.pc_device = phone.jar.pc_device; await adminPhone.login('admin');
  assert.equal((await adminPhone.get('/api/backups')).status, 403, 'backup só no computador principal');
  const dev = (await admin.get('/api/lan')).body.devices[0]; assert.equal(dev.name, 'Celular da recepção');
  await admin.del(`/api/devices/${dev.id}`);
  assert.equal((await phone.get('/api/bootstrap')).body.code, 'NOT_PAIRED');
  // Cookie de sessão roubado do computador não entra pelo Wi-Fi.
  await admin.put('/api/settings', { ...(await admin.get('/api/bootstrap')).body.settings, lanEnabled: false });
  await assert.rejects(phone.get('/api/session'));
});

/* ---------- Migração ---------- */
const { createRequire } = await import('node:module'), legacyRequire = createRequire(import.meta.url), legacyMigrations = legacyRequire('../../../js/core/migrations.js'), supernumerary = legacyRequire('../../../js/core/supernumerary-migration.js');
const enc = b => Buffer.from(Buffer.from(b).toString('base64')), dec = b => Buffer.from(b.toString(), 'base64').toString();
const sha = x => crypto.createHash('sha256').update(x).digest('hex');
/** Usa o próprio código do sistema antigo para criar as tabelas: se ele mudar, este teste percebe. */
async function legacyDir() {
  const src = fs.readFileSync(new URL('../../../js/database.js', import.meta.url), 'utf8'), ddl = src.match(/CREATE TABLE IF NOT EXISTS usuarios[\s\S]*?configuracoes \([\s\S]*?\);/)[0], SQL = await initSqlJs(), dir = tmp();
  const extra = `ALTER TABLE pacientes ADD COLUMN alergias TEXT; ALTER TABLE pacientes ADD COLUMN comorbidades TEXT; ALTER TABLE pacientes ADD COLUMN medicamentos_continuos TEXT; ALTER TABLE pacientes ADD COLUMN tipo_sanguineo TEXT; ALTER TABLE pacientes ADD COLUMN sexo TEXT; ALTER TABLE pacientes ADD COLUMN uid TEXT;
    ALTER TABLE profissionais ADD COLUMN tipo_conselho TEXT DEFAULT 'CRM'; ALTER TABLE profissionais ADD COLUMN profissao TEXT; ALTER TABLE profissionais ADD COLUMN uid TEXT; ALTER TABLE usuarios ADD COLUMN profissional_id INTEGER; ALTER TABLE agenda ADD COLUMN chegada_em TEXT; ALTER TABLE agenda ADD COLUMN procedimento_id INTEGER; ALTER TABLE agenda ADD COLUMN duracao_minutos INTEGER DEFAULT 30;
    CREATE TABLE prontuario_adendos (id INTEGER PRIMARY KEY, atendimento_id INTEGER, paciente_id INTEGER, profissional_id INTEGER, autor_nome TEXT, motivo TEXT, texto TEXT, criado_em TEXT);`;
  const db = new SQL.Database(); db.exec(ddl); db.exec(extra); for (const m of [...legacyMigrations.MIGRATIONS.filter(x => x.version > 1).flatMap(x => x.sql), ...supernumerary.MIGRATION.sql]) db.exec(m); for (const c of supernumerary.MIGRATION.columns) db.exec(`ALTER TABLE ${c.table} ADD COLUMN ${c.column} ${c.definition}`);
  db.exec(`INSERT INTO usuarios(id,nome,usuario,senha,nivel,profissional_id) VALUES (1,'Dona','admin','${sha('123')}','admin',NULL),(2,'Dr. Legado','legado','${sha('senha-antiga-boa')}','medico',1),(3,'Balcão','balcao','textopuro99','recepcao',NULL);
    INSERT INTO profissionais(id,nome,especialidade,crm,percentual_repasse,uid) VALUES (1,'Dr. Legado','Cardiologia','CRM 1',30,'aa11'),(2,'Lia Psi','Psicologia','06/1',50,'bb22');
    INSERT INTO procedimentos(id,nome,valor_particular) VALUES (1,'Consulta',150.5);
    INSERT INTO pacientes(id,nome,cpf,data_nascimento,uid,celular) VALUES (1,'Antigo Um','529.982.247-25','25/12/1980','p1','16 9999'),(2,'Antigo Dois','','99/99/1980','p2','');
    INSERT INTO agenda(id,paciente_id,profissional_id,data,hora,status,procedimento_id,duracao_minutos) VALUES (1,1,1,'09/06/2026','09:00','realizado',1,45),(2,1,1,'11/06/2026','10:00','agendado',1,30),(3,2,1,'11/06/2026','11:00','cancelado',NULL,30),(4,99,1,'11/06/2026','12:00','agendado',NULL,30);
    INSERT INTO grade_horarios(profissional_id,dia_semana,hora_inicio,hora_fim,intervalo_minutos) VALUES (1,0,'08:00','12:00',20),(1,6,'08:00','10:00',20);
    INSERT INTO documentos_templates(nome,conteudo) VALUES ('Atestado','{paciente_nome}');
    INSERT INTO configuracoes VALUES ('nome_clinica','Clínica Antiga');
    INSERT INTO caixa(id,tipo,valor,forma_pagamento,data) VALUES (1,'entrada',10,'dinheiro','2026-06-01 10:00:00'),(2,'entrada',150.5,'pix','2026-06-09 10:00:00'),(3,'saida',5,'dinheiro','2026-06-02 10:00:00');
    INSERT INTO financeiro_lancamentos(id,tipo,descricao,categoria_id,paciente_id,profissional_id,agenda_id,valor,vencimento_em,competencia,status,forma_pagamento,pago_em) VALUES (1,'receita','Consulta',1,1,1,1,150.5,'2026-06-09','2026-06','pago','pix','2026-06-09 10:00:00'),(2,'receita','Retorno pago',1,1,1,NULL,80,'2026-06-20','2026-06','pendente',NULL,NULL),(3,'despesa','Repasse junho',5,NULL,1,NULL,45.15,'2026-06-10','2026-06','pago','pix','2026-06-10'),(4,'despesa','Aluguel',5,NULL,NULL,NULL,0,'2026-06-10','2026-06','pendente',NULL,NULL);
    INSERT INTO financeiro_caixa_links(financeiro_lancamento_id,caixa_id) VALUES (1,2); INSERT INTO repasses(id,profissional_id,periodo_inicio,periodo_fim,valor_bruto,percentual,valor_repasse,status) VALUES (1,1,'2026-06-01','2026-06-09',150.5,30,45.15,'pago'); INSERT INTO financeiro_repasse_links(financeiro_lancamento_id,repasse_id) VALUES (3,1);
    INSERT INTO estoque_itens(id,nome,codigo,estoque_atual,estoque_minimo) VALUES (1,'Luva','L1',7,2); INSERT INTO estoque_movimentos(id,item_id,tipo,quantidade,delta,estoque_antes,estoque_depois,validade) VALUES (1,1,'entrada',10,10,0,10,'2027-01-01'),(2,1,'saida',2,-2,10,8,NULL); INSERT INTO procedimento_estoque(procedimento_id,item_id,quantidade) VALUES (1,1,0.5);
    INSERT INTO convenios(id,nome,codigo) VALUES (1,'Saúde Fictícia','99'); INSERT INTO crm_pacientes(paciente_id,origem,proximo_contato_em) VALUES (1,'Indicação','2026-06-15'); INSERT INTO crm_interacoes(paciente_id,tipo,descricao) VALUES (1,'ligacao','Ligou'); INSERT INTO mensagens_whatsapp(tipo,origem_tipo,origem_id,dedupe_key,mensagem) VALUES ('retorno','agenda',1,'k','oi');`);
  db.exec(`
    INSERT INTO prontuario_atendimentos(id,paciente_id,profissional_id,data_hora,subjetivo_queixa,peso) VALUES (1,1,1,'09/06/2026 09:05','texto velho',70),(2,2,2,'01/06/2026 10:00','sessão antiga',NULL);`);
  const put = (d, f) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), enc(JSON.stringify(Array.from(d.export())))); };
  const pro = new SQL.Database(db.export());
  pro.exec(`DELETE FROM prontuario_atendimentos WHERE profissional_id<>1; UPDATE pacientes SET alergias='Penicilina' WHERE id=1;
    INSERT INTO prontuario_atendimentos(id,paciente_id,profissional_id,data_hora,subjetivo_queixa,peso,frequencia_cardiaca,finalizado) VALUES (3,1,1,'10/06/2026, 08:00:00','registro novo','70','80 bpm',1),(4,2,1,'10/06/2026 08:30','rascunho',NULL,'irregular',0);
    INSERT INTO exames_laboratoriais(id,paciente_id,data_coleta,laboratorio,status_revisao) VALUES (1,1,'2026-06-01','Lab','revisado'); INSERT INTO exames_resultados(exame_id,marcador,valor,unidade,referencia_min,referencia_max) VALUES (1,'Glicose',101,'mg/dL',70,99); INSERT INTO pendencias_clinicas(paciente_id,titulo) VALUES (1,'Rever exame');
    INSERT INTO odontogramas(id,paciente_id) VALUES (1,1); INSERT INTO odontograma_elementos(id,external_id,odontograma_id,profissional_id,dente_referencia_fdi,indice,denticao) VALUES (1,'x1',1,1,18,1,'permanente'); INSERT INTO odontograma_condicoes(odontograma_id,dente,face,condicao,elemento_dental_id) VALUES (1,16,'oclusal','carie',NULL),(1,18,NULL,'fratura',1),(1,99,NULL,'carie',NULL);
    INSERT INTO planos_tratamento(id,paciente_id,profissional_id,titulo,status) VALUES (1,1,1,'Plano velho','em_tratamento'); INSERT INTO plano_tratamento_itens(id,plano_id,procedimento_id,descricao,dente,quantidade,valor_unitario,desconto,status) VALUES (1,1,1,'Restauração',16,1,200,20,'realizado'),(2,1,NULL,'Limpeza',NULL,1.5,100,0,'planejado'); INSERT INTO orcamentos_odontologicos(id,plano_id,paciente_id,versao,status) VALUES (1,1,1,1,'cancelado'),(2,1,1,2,'parcial'); INSERT INTO orcamento_odontologico_itens(orcamento_id,plano_item_id,descricao,dente,quantidade,valor_unitario,desconto,status) VALUES (2,1,'Restauração',16,1,200,20,'aprovado'),(2,2,'Limpeza',NULL,1.5,100,0,'pendente');
    INSERT INTO prontuario_adendos VALUES (1,3,1,1,'Dr. Legado','erro','corrigido','2026-06-10 09:00:00');
    INSERT INTO documentos_emitidos(tipo,paciente_id,profissional_id,titulo,conteudo) VALUES ('atestado',1,1,'Atestado','texto do atestado');
    INSERT INTO arquivos_clinicos(id,paciente_id,categoria,nome_arquivo,caminho_arquivo) VALUES (1,1,'Exame','raio-x.png','C:\\\\Users\\\\x\\\\files\\\\u1.png'),(2,1,'Exame','sumiu.pdf','C:\\\\x\\\\nada.pdf');
    INSERT INTO consentimentos(paciente_id,tipo,autorizado,aceito_em) VALUES (1,'LGPD',1,'09/06/2026 09:00');`);
  put(db, 'data/clinic/clinic.db.enc'); put(pro, 'data/professionals/aa11/clinical.db.enc');
  fs.mkdirSync(path.join(dir, 'data/professionals/aa11/files')); fs.writeFileSync(path.join(dir, 'data/professionals/aa11/files/u1.png'), 'imagem-ficticia');
  db.close(); pro.close(); return dir;
}
const tree = d => fs.readdirSync(d, { recursive: true }).filter(f => fs.statSync(path.join(d, f)).isFile()).sort().map(f => `${f}:${sha(fs.readFileSync(path.join(d, f)))}`);

test('migração do sistema antigo: traz tudo, conta tudo e não toca nos originais', async t => {
  const dir = await legacyDir(), before = tree(dir), s = await start({ withSeed: false, legacy: { dir, decrypt: dec } }); t.after(() => s.app.close());
  const c = client(s.url); assert.equal((await c.get('/api/session')).body.legacyFound, true);
  const r = (await c.post('/api/legacy/import')); assert.equal(r.status, 200, JSON.stringify(r.body));
  const { counts, problems, waiting } = r.body, n = k => [counts[k].found, counts[k].migrated];
  assert.deepEqual(n('pacientes'), [2, 2]); assert.deepEqual(n('usuarios'), [3, 3]); assert.deepEqual(n('agenda'), [4, 3]); assert.deepEqual(n('prontuario_atendimentos'), [4, 4]);
  assert.deepEqual(n('arquivos_clinicos'), [2, 1]); assert.deepEqual(n('prontuario_adendos'), [1, 1]); assert.deepEqual(n('consentimentos'), [1, 1]); assert.deepEqual(waiting, { mensagens_whatsapp: 1 });
  assert.deepEqual(n('financeiro_lancamentos'), [4, 3]); assert.deepEqual(n('caixa'), [3, 3]); assert.deepEqual(n('odontograma_condicoes'), [3, 2]); assert.deepEqual(n('planos_tratamento'), [1, 1]);
  const one = (sql, ...a) => Object.values(s.app.ctx.db.prepare(sql).get(...a))[0]; assert.equal(one('SELECT SUM(amount_cents) FROM payment'), 16050, 'caixa ligado ao lançamento não conta duas vezes'); assert.equal(one('SELECT SUM(amount_cents) FROM expense'), 5015); assert.equal(one('SELECT COUNT(*) FROM expense WHERE payout_id IS NOT NULL'), 1); assert.equal(one('SELECT SUM(delta_milli) FROM stock_move'), 7000, 'saldo igual ao que o antigo mostrava'); assert.equal(one("SELECT COUNT(*) FROM charge c WHERE appointment_id IS NOT NULL"), 1);
  assert.deepEqual(s.app.ctx.db.prepare('SELECT description,unit_cents u,discount_cents d,decision,done_at IS NOT NULL AS done FROM quote_item ORDER BY position').all().map(x => ({ ...x })), [{ description: 'Restauração', u: 20000, d: 2000, decision: 'approved', done: 1 }, { description: 'Limpeza', u: 15000, d: 0, decision: 'pending', done: 0 }]);
  assert.deepEqual(problems.map(p => p.table).sort(), ['agenda', 'arquivos_clinicos', 'financeiro_lancamentos', 'odontograma_condicoes', 'pacientes']);
  assert.deepEqual(tree(dir), before, 'originais intactos'); assert.ok(fs.existsSync(path.join(s.dir, 'legacy-original/data/clinic/clinic.db.enc')));
  assert.equal((await client(s.url).post('/api/legacy/import')).status, 403, 'não migra duas vezes');
  await c.login('admin', '123'); assert.equal((await c.get('/api/bootstrap')).body.code, 'PASSWORD_CHANGE');
  await c.post('/api/password', { current: '123', next: 'senha-nova-da-dona' });
  const boot = (await c.get('/api/bootstrap')).body, dr = boot.professionals.find(p => p.name === 'Dr. Legado');
  assert.equal(boot.settings.clinicName, 'Clínica Antiga'); assert.deepEqual(Object.keys(dr.hours), ['0', '1'], '0 do antigo é segunda, 6 é domingo'); assert.equal(dr.defaultMinutes, 20); assert.equal(dr.payoutBp, 3000);
  assert.equal(boot.professionals.find(p => p.name === 'Lia Psi').profession, 'psicologia'); assert.equal(boot.procedures[0].priceCents, 15050);
  const doc = client(s.url); await doc.login('legado', 'senha-antiga-boa');
  const day = (await doc.get('/api/agenda?from=2026-06-09&to=2026-06-11')).body.items; assert.deepEqual(day.map(a => [a.start, a.durationMin, a.status]), [['09:00', 45, 'done'], ['10:00', 30, 'scheduled'], ['11:00', 30, 'cancelled']]);
  const pid = day[0].patientId, tl = (await doc.get(`/api/patients/${pid}/timeline`)).body.items, recs = tl.filter(i => i.type === 'record');
  assert.deepEqual(recs.map(x => x.record.data.subjective), ['registro novo', 'texto velho']); assert.equal(recs[0].record.data.heartRate, 80); assert.equal(recs[0].record.addenda[0].text, 'corrigido');
  assert.equal((await doc.get(`/api/patients/${pid}`)).body.clinical.allergies, 'Penicilina');
  const img = tl.find(i => i.type === 'attachment'); assert.equal((await doc.get(`/api/attachments/${img.id}/file`)).body.toString(), 'imagem-ficticia');
  const draft = (await doc.get('/api/records/drafts')).body; assert.equal(draft.length, 1);
  assert.match((await doc.get(`/api/records/${draft[0].id}`)).body.data.objective, /irregular/, 'valor que não cabe no campo não se perde');
  await client(s.url).login('balcao', 'textopuro99');
});

test('migração que falha não deixa nada pela metade', async t => {
  const dir = await legacyDir(), s = await start({ withSeed: false, legacy: { dir, decrypt: () => { throw new Error('chave de outro computador'); } } }); t.after(() => s.app.close());
  const c = client(s.url); assert.equal((await c.post('/api/legacy/import')).status, 422);
  assert.equal((await c.get('/api/session')).body.needsSetup, true);
  assert.equal(s.app.ctx.db.prepare('SELECT COUNT(*) n FROM patient').get().n, 0);
});
