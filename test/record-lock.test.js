const test = require('node:test');
const assert = require('node:assert/strict');
const initSqlJs = require('sql.js');
const migrations = require('../js/core/migrations.js');
const recordLock = require('../js/core/record-lock.js');
const isolation = require('../js/core/data-isolation.js');

async function setup() {
  const SQL = await initSqlJs();
  const raw = new SQL.Database();
  const db = {
    query(sql, params = []) { const s = raw.prepare(sql); s.bind(params); const rows = []; while (s.step()) rows.push(s.getAsObject()); s.free(); return rows; },
    run(sql, params = []) { raw.run(sql, params); }
  };
  raw.run(`CREATE TABLE prontuario_atendimentos (id INTEGER PRIMARY KEY, paciente_id INTEGER, profissional_id INTEGER, plano_conduta TEXT, finalizado INTEGER DEFAULT 1);
    INSERT INTO prontuario_atendimentos VALUES (1,10,1,'original',1),(2,10,1,'rascunho',0),(3,11,2,'de outro',1),(4,10,1,'legado',NULL);`);
  recordLock.MIGRATION.sql.forEach(sql => raw.run(sql));
  return db;
}

test('registro finalizado não muda nem é apagado por SQL direto', async () => {
  const db = await setup();
  for (const id of [1, 4]) {
    assert.throws(() => db.run("UPDATE prontuario_atendimentos SET plano_conduta='x' WHERE id=?", [id]), /não pode ser alterado/);
    assert.throws(() => db.run('UPDATE prontuario_atendimentos SET finalizado=0 WHERE id=?', [id]), /não pode ser alterado/);
    assert.throws(() => db.run('DELETE FROM prontuario_atendimentos WHERE id=?', [id]), /não pode ser alterado/);
  }
  assert.equal(db.query('SELECT plano_conduta p FROM prontuario_atendimentos WHERE id=1')[0].p, 'original');
});

test('rascunho muda até ser finalizado', async () => {
  const db = await setup();
  db.run("UPDATE prontuario_atendimentos SET plano_conduta='novo',finalizado=1 WHERE id=2");
  assert.throws(() => db.run("UPDATE prontuario_atendimentos SET plano_conduta='y' WHERE id=2"), /não pode ser alterado/);
});

test('adendo exige motivo, registro finalizado e o mesmo profissional, e não muda depois', async () => {
  const db = await setup();
  const add = (atendimento, paciente, profissional, motivo = 'Correção') => db.run('INSERT INTO prontuario_adendos (atendimento_id,paciente_id,profissional_id,autor_nome,motivo,texto) VALUES (?,?,?,?,?,?)', [atendimento, paciente, profissional, 'Ana', motivo, 'texto']);
  add(1, 10, 1);
  assert.throws(() => add(2, 10, 1), /registro finalizado/);
  assert.throws(() => add(3, 11, 1), /mesmo profissional/);
  assert.throws(() => add(1, 10, 1, '  '));
  assert.throws(() => db.run("UPDATE prontuario_adendos SET texto='z'"), /não pode ser alterado/);
  assert.throws(() => db.run('DELETE FROM prontuario_adendos'), /não pode ser excluído/);
});

test('a cópia filtrada do profissional sai sem dados de outro e volta travada', async () => {
  const db = await setup();
  db.run("INSERT INTO prontuario_adendos (atendimento_id,paciente_id,profissional_id,autor_nome,motivo,texto) VALUES (3,11,2,'Bia','m','t'),(1,10,1,'Ana','m','t')");
  isolation.pruneProfessionalDatabase(db, 1, [10]);
  assert.deepEqual(db.query('SELECT id FROM prontuario_atendimentos ORDER BY id').map(r => r.id), [1, 2, 4]);
  assert.equal(db.query('SELECT COUNT(*) c FROM prontuario_adendos')[0].c, 1);
  assert.throws(() => db.run('DELETE FROM prontuario_atendimentos WHERE id=1'), /não pode ser alterado/);
});

test('adendo é tratado como dado clínico e a migração entra uma vez só', () => {
  assert.equal(isolation.touchesClinicalTable('SELECT * FROM prontuario_adendos'), true);
  recordLock.install(migrations); recordLock.install(migrations);
  assert.equal(migrations.MIGRATIONS.filter(item => item.version === recordLock.VERSION).length, 1);
});
