/**
 * Registro clínico finalizado é imutável. A trava fica no banco (triggers), então vale
 * também para quem tentar alterar por fora da tela. Correção só por adendo.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) {
    root.PlennusRecordLock = api;
    if (root.PlennusMigrations) api.install(root.PlennusMigrations);
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const VERSION = 6;
  const LOCKED = 'Registro finalizado não pode ser alterado. Use um adendo.';

  const TABLE_SQL = [
    `CREATE TABLE IF NOT EXISTS prontuario_adendos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      atendimento_id INTEGER NOT NULL,
      paciente_id INTEGER NOT NULL,
      profissional_id INTEGER NOT NULL,
      autor_nome TEXT NOT NULL,
      motivo TEXT NOT NULL CHECK (length(trim(motivo)) > 0),
      texto TEXT NOT NULL CHECK (length(trim(texto)) > 0),
      criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (atendimento_id) REFERENCES prontuario_atendimentos(id)
    )`,
    'CREATE INDEX IF NOT EXISTS idx_adendos_atendimento ON prontuario_adendos(atendimento_id,id)'
  ];

  const TRIGGERS = {
    trg_prontuario_lock_update: `CREATE TRIGGER IF NOT EXISTS trg_prontuario_lock_update
      BEFORE UPDATE ON prontuario_atendimentos WHEN COALESCE(OLD.finalizado,1)=1
      BEGIN SELECT RAISE(ABORT,'${LOCKED}'); END`,
    trg_prontuario_lock_delete: `CREATE TRIGGER IF NOT EXISTS trg_prontuario_lock_delete
      BEFORE DELETE ON prontuario_atendimentos WHEN COALESCE(OLD.finalizado,1)=1
      BEGIN SELECT RAISE(ABORT,'${LOCKED}'); END`,
    trg_adendo_lock_insert: `CREATE TRIGGER IF NOT EXISTS trg_adendo_lock_insert
      BEFORE INSERT ON prontuario_adendos
      WHEN NOT EXISTS (SELECT 1 FROM prontuario_atendimentos a WHERE a.id=NEW.atendimento_id
        AND COALESCE(a.finalizado,1)=1 AND a.paciente_id=NEW.paciente_id AND a.profissional_id=NEW.profissional_id)
      BEGIN SELECT RAISE(ABORT,'O adendo só vale para registro finalizado do mesmo profissional.'); END`,
    trg_adendo_lock_update: `CREATE TRIGGER IF NOT EXISTS trg_adendo_lock_update
      BEFORE UPDATE ON prontuario_adendos BEGIN SELECT RAISE(ABORT,'Adendo não pode ser alterado.'); END`,
    trg_adendo_lock_delete: `CREATE TRIGGER IF NOT EXISTS trg_adendo_lock_delete
      BEFORE DELETE ON prontuario_adendos BEGIN SELECT RAISE(ABORT,'Adendo não pode ser excluído.'); END`
  };

  const MIGRATION = Object.freeze({
    version: VERSION,
    name: 'clinical_record_lock',
    sql: Object.freeze([...TABLE_SQL, ...Object.values(TRIGGERS)])
  });

  function dropTriggers(database) {
    Object.keys(TRIGGERS).forEach(name => database.run(`DROP TRIGGER IF EXISTS ${name}`));
  }

  function createTriggers(database) {
    Object.values(TRIGGERS).forEach(sql => database.run(sql));
  }

  function install(migrations) {
    if (!Array.isArray(migrations?.MIGRATIONS)) throw new Error('Registro de migrations indisponível.');
    if (!migrations.MIGRATIONS.some(item => Number(item.version) === VERSION)) migrations.MIGRATIONS.push(MIGRATION);
    migrations.MIGRATIONS.sort((a, b) => Number(a.version) - Number(b.version));
    migrations.CURRENT_SCHEMA_VERSION = Math.max(Number(migrations.CURRENT_SCHEMA_VERSION) || 0, VERSION);
    return migrations;
  }

  return { VERSION, MIGRATION, LOCKED, TRIGGERS, dropTriggers, createTriggers, install };
});
