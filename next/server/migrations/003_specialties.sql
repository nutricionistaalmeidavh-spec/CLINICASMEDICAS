ALTER TABLE record ADD COLUMN restricted INTEGER NOT NULL DEFAULT 0 CHECK (restricted IN (0,1));
CREATE TABLE exam (id TEXT PRIMARY KEY, legacy_key TEXT UNIQUE, patient_id TEXT NOT NULL REFERENCES patient(id), professional_id TEXT NOT NULL REFERENCES professional(id), collected_on TEXT NOT NULL, data_sealed TEXT NOT NULL, reviewed_at TEXT, revision INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL) STRICT;
CREATE INDEX idx_exam_patient ON exam(patient_id, collected_on);
CREATE TABLE dental_mark (id TEXT PRIMARY KEY, legacy_key TEXT UNIQUE, patient_id TEXT NOT NULL REFERENCES patient(id), professional_id TEXT NOT NULL REFERENCES professional(id), data_sealed TEXT NOT NULL, created_at TEXT NOT NULL, resolved_at TEXT, resolved_reason TEXT) STRICT;
CREATE INDEX idx_dental_patient ON dental_mark(patient_id);
CREATE TRIGGER trg_dental_lock BEFORE UPDATE ON dental_mark WHEN OLD.data_sealed <> NEW.data_sealed OR OLD.resolved_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'Marcação do odontograma não pode ser alterada. Encerre e faça outra.'); END;
CREATE TRIGGER trg_dental_delete BEFORE DELETE ON dental_mark BEGIN SELECT RAISE(ABORT, 'Marcação do odontograma não pode ser excluída.'); END;
CREATE TABLE task (id TEXT PRIMARY KEY, legacy_key TEXT UNIQUE, patient_id TEXT NOT NULL REFERENCES patient(id), professional_id TEXT NOT NULL REFERENCES professional(id), title_sealed TEXT NOT NULL, due_on TEXT, done_at TEXT, created_at TEXT NOT NULL) STRICT;
CREATE INDEX idx_task ON task(professional_id, done_at, due_on);
-- Contato da recepção com o paciente. Sem dado de saúde.
CREATE TABLE followup (id TEXT PRIMARY KEY, legacy_key TEXT UNIQUE, patient_id TEXT NOT NULL REFERENCES patient(id), kind TEXT NOT NULL CHECK (kind IN ('return','quote','package','birthday','inactive','payment','other')), note TEXT NOT NULL DEFAULT '', due_on TEXT NOT NULL, done_at TEXT, outcome TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;
CREATE INDEX idx_followup ON followup(patient_id, kind, created_at);
CREATE INDEX idx_followup_due ON followup(due_on) WHERE done_at IS NULL;
INSERT INTO schema_migrations(version) VALUES (3);
