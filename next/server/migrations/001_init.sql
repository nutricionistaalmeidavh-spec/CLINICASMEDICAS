-- Colunas *_sealed guardam texto cifrado (AES-256-GCM). A chave fica fora do banco.
CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))) STRICT;
CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), data_json TEXT NOT NULL CHECK (json_valid(data_json)), revision INTEGER NOT NULL DEFAULT 0) STRICT;
INSERT INTO settings(id, data_json) VALUES (1, '{}');

CREATE TABLE professional (
  id TEXT PRIMARY KEY, legacy_id INTEGER UNIQUE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  profession TEXT NOT NULL, specialty TEXT NOT NULL DEFAULT '', council TEXT NOT NULL DEFAULT '', registry TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT 'teal',
  default_minutes INTEGER NOT NULL DEFAULT 30 CHECK (default_minutes BETWEEN 5 AND 480),
  default_price_cents INTEGER CHECK (default_price_cents >= 0),
  no_show_charges INTEGER NOT NULL DEFAULT 0 CHECK (no_show_charges IN (0,1)),
  payout_bp INTEGER NOT NULL DEFAULT 0 CHECK (payout_bp BETWEEN 0 AND 10000),
  hours_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(hours_json)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), revision INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
) STRICT;

CREATE TABLE operator_account (
  id TEXT PRIMARY KEY, legacy_id INTEGER UNIQUE,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE, display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','manager','professional','reception')),
  professional_id TEXT UNIQUE REFERENCES professional(id),
  password_salt TEXT, password_hash TEXT, legacy_sha256 TEXT,
  must_change INTEGER NOT NULL DEFAULT 0 CHECK (must_change IN (0,1)),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)), created_at TEXT NOT NULL,
  CHECK (role = 'professional' OR professional_id IS NULL),
  CHECK (password_hash IS NOT NULL OR legacy_sha256 IS NOT NULL)
) STRICT;

CREATE TABLE room (id TEXT PRIMARY KEY, name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60), active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), revision INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE procedure_type (
  id TEXT PRIMARY KEY, legacy_id INTEGER UNIQUE, name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  minutes INTEGER CHECK (minutes BETWEEN 5 AND 480), price_cents INTEGER CHECK (price_cents >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), revision INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE patient (
  id TEXT PRIMARY KEY, legacy_id INTEGER UNIQUE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160), social_name TEXT NOT NULL DEFAULT '',
  birth_date TEXT, cpf TEXT NOT NULL DEFAULT '', sex TEXT NOT NULL DEFAULT '',
  mobile TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  zip TEXT NOT NULL DEFAULT '', street TEXT NOT NULL DEFAULT '', number TEXT NOT NULL DEFAULT '', district TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '',
  how_found TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  guardian_name TEXT NOT NULL DEFAULT '', guardian_cpf TEXT NOT NULL DEFAULT '', guardian_relation TEXT NOT NULL DEFAULT '', guardian_phone TEXT NOT NULL DEFAULT '',
  payer_kind TEXT NOT NULL DEFAULT 'self' CHECK (payer_kind IN ('self','guardian','other')), payer_name TEXT NOT NULL DEFAULT '', payer_cpf TEXT NOT NULL DEFAULT '',
  clinical_sealed TEXT, search TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), revision INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_patient_name ON patient(active, name COLLATE NOCASE);
CREATE INDEX idx_patient_cpf ON patient(cpf) WHERE cpf <> '';
CREATE TABLE patient_professional (patient_id TEXT NOT NULL REFERENCES patient(id), professional_id TEXT NOT NULL REFERENCES professional(id), created_at TEXT NOT NULL, PRIMARY KEY (patient_id, professional_id)) STRICT, WITHOUT ROWID;

CREATE TABLE series (id TEXT PRIMARY KEY, freq TEXT NOT NULL CHECK (freq IN ('week','month')), interval_n INTEGER NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;
CREATE TABLE appointment (
  id TEXT PRIMARY KEY, legacy_id INTEGER UNIQUE,
  series_id TEXT REFERENCES series(id), series_index INTEGER,
  patient_id TEXT NOT NULL REFERENCES patient(id), professional_id TEXT NOT NULL REFERENCES professional(id),
  room_id TEXT REFERENCES room(id), procedure_id TEXT REFERENCES procedure_type(id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  start_min INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1435), end_min INTEGER NOT NULL CHECK (end_min > start_min AND end_min <= 1440),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','confirmed','arrived','called','in_service','done','no_show','cancelled')),
  kind TEXT NOT NULL DEFAULT 'visit' CHECK (kind IN ('visit','return')),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0), charge INTEGER NOT NULL DEFAULT 0 CHECK (charge IN (0,1)),
  overbooked INTEGER NOT NULL DEFAULT 0 CHECK (overbooked IN (0,1)),
  arrived_at TEXT, called_at TEXT, started_at TEXT, finished_at TEXT, cancel_reason TEXT,
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 500),
  revision INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK (status <> 'cancelled' OR length(trim(cancel_reason)) > 0)
) STRICT;
CREATE INDEX idx_appointment_day ON appointment(date, professional_id, start_min);
CREATE INDEX idx_appointment_room ON appointment(room_id, date) WHERE room_id IS NOT NULL;
CREATE INDEX idx_appointment_patient ON appointment(patient_id, date);
CREATE INDEX idx_appointment_series ON appointment(series_id, series_index) WHERE series_id IS NOT NULL;
-- O que já foi atendido não volta a mudar de dia, de paciente ou de profissional.
CREATE TRIGGER trg_appointment_done BEFORE UPDATE ON appointment WHEN OLD.status = 'done'
  AND (NEW.date <> OLD.date OR NEW.start_min <> OLD.start_min OR NEW.patient_id <> OLD.patient_id OR NEW.professional_id <> OLD.professional_id OR NEW.status <> 'done')
  BEGIN SELECT RAISE(ABORT, 'Atendimento realizado não pode ser alterado.'); END;

CREATE TABLE schedule_block (
  id TEXT PRIMARY KEY, professional_id TEXT REFERENCES professional(id), date_from TEXT NOT NULL, date_to TEXT NOT NULL CHECK (date_to >= date_from),
  weekday INTEGER CHECK (weekday BETWEEN 0 AND 6), start_min INTEGER, end_min INTEGER, reason TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  CHECK ((start_min IS NULL) = (end_min IS NULL)), CHECK (start_min IS NULL OR end_min > start_min)
) STRICT;
CREATE TABLE waitlist (
  id TEXT PRIMARY KEY, patient_id TEXT NOT NULL REFERENCES patient(id), professional_id TEXT REFERENCES professional(id), procedure_id TEXT REFERENCES procedure_type(id),
  preference TEXT NOT NULL DEFAULT '' CHECK (length(preference) <= 200), status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','booked','removed')),
  appointment_id TEXT REFERENCES appointment(id), created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_waitlist ON waitlist(status, created_at);

CREATE TABLE record (
  id TEXT PRIMARY KEY, legacy_key TEXT UNIQUE, patient_id TEXT NOT NULL REFERENCES patient(id), professional_id TEXT NOT NULL REFERENCES professional(id),
  appointment_id TEXT UNIQUE REFERENCES appointment(id), template TEXT NOT NULL, template_version INTEGER NOT NULL, occurred_at TEXT NOT NULL,
  data_sealed TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','final')),
  finalized_at TEXT, finalized_by TEXT, revision INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK ((status = 'final') = (finalized_at IS NOT NULL))
) STRICT;
CREATE INDEX idx_record_patient ON record(patient_id, occurred_at);
CREATE TABLE addendum (
  id TEXT PRIMARY KEY, record_id TEXT NOT NULL REFERENCES record(id), professional_id TEXT NOT NULL REFERENCES professional(id), author_name TEXT NOT NULL,
  body_sealed TEXT NOT NULL, created_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_addendum_record ON addendum(record_id, created_at);
CREATE TRIGGER trg_record_lock_update BEFORE UPDATE ON record WHEN OLD.status = 'final' BEGIN SELECT RAISE(ABORT, 'Registro finalizado não pode ser alterado. Use um adendo.'); END;
CREATE TRIGGER trg_record_lock_delete BEFORE DELETE ON record WHEN OLD.status = 'final' BEGIN SELECT RAISE(ABORT, 'Registro finalizado não pode ser excluído.'); END;
CREATE TRIGGER trg_addendum_insert BEFORE INSERT ON addendum WHEN NOT EXISTS (SELECT 1 FROM record r WHERE r.id = NEW.record_id AND r.status = 'final' AND r.professional_id = NEW.professional_id)
  BEGIN SELECT RAISE(ABORT, 'O adendo só vale para registro finalizado do mesmo profissional.'); END;
CREATE TRIGGER trg_addendum_update BEFORE UPDATE ON addendum BEGIN SELECT RAISE(ABORT, 'Adendo não pode ser alterado.'); END;
CREATE TRIGGER trg_addendum_delete BEFORE DELETE ON addendum BEGIN SELECT RAISE(ABORT, 'Adendo não pode ser excluído.'); END;

CREATE TABLE document_template (id TEXT PRIMARY KEY, legacy_id INTEGER UNIQUE, name TEXT NOT NULL, body TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), revision INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE document (
  id TEXT PRIMARY KEY, legacy_key TEXT UNIQUE, patient_id TEXT NOT NULL REFERENCES patient(id), professional_id TEXT NOT NULL REFERENCES professional(id),
  title TEXT NOT NULL, body_sealed TEXT NOT NULL, issued_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_document_patient ON document(patient_id, issued_at);
CREATE TRIGGER trg_document_update BEFORE UPDATE ON document BEGIN SELECT RAISE(ABORT, 'Documento emitido não pode ser alterado.'); END;
CREATE TRIGGER trg_document_delete BEFORE DELETE ON document BEGIN SELECT RAISE(ABORT, 'Documento emitido não pode ser excluído.'); END;
CREATE TABLE attachment (
  id TEXT PRIMARY KEY, legacy_key TEXT UNIQUE, patient_id TEXT NOT NULL REFERENCES patient(id), professional_id TEXT NOT NULL REFERENCES professional(id),
  category TEXT NOT NULL DEFAULT 'Outros', name_sealed TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, created_at TEXT NOT NULL, hidden_at TEXT, hidden_reason TEXT
) STRICT;
CREATE INDEX idx_attachment_patient ON attachment(patient_id, created_at);
CREATE TABLE consent (
  id TEXT PRIMARY KEY, legacy_key TEXT UNIQUE, patient_id TEXT NOT NULL REFERENCES patient(id), kind TEXT NOT NULL, body TEXT NOT NULL, granted_by TEXT NOT NULL,
  granted_at TEXT NOT NULL, revoked_at TEXT, revoked_reason TEXT, created_by TEXT NOT NULL
) STRICT;
CREATE INDEX idx_consent_patient ON consent(patient_id);
CREATE TABLE emergency_access (id TEXT PRIMARY KEY, operator_id TEXT NOT NULL REFERENCES operator_account(id), patient_id TEXT NOT NULL REFERENCES patient(id), reason TEXT NOT NULL CHECK (length(trim(reason)) >= 10), created_at TEXT NOT NULL, expires_at TEXT NOT NULL) STRICT;
CREATE INDEX idx_emergency ON emergency_access(operator_id, patient_id, expires_at);
CREATE TABLE emergency_notice (access_id TEXT NOT NULL REFERENCES emergency_access(id), professional_id TEXT NOT NULL REFERENCES professional(id), seen_at TEXT, PRIMARY KEY (access_id, professional_id)) STRICT, WITHOUT ROWID;

CREATE TABLE device (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, paired_by TEXT NOT NULL, created_at TEXT NOT NULL, last_seen_at TEXT, revoked_at TEXT) STRICT;
CREATE TABLE command_log (command_id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, route TEXT NOT NULL, body_hash TEXT NOT NULL, status INTEGER NOT NULL, response_sealed TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;
CREATE TABLE audit_log (id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor_id TEXT NOT NULL, action TEXT NOT NULL, entity TEXT NOT NULL, entity_id TEXT, detail_json TEXT NOT NULL DEFAULT '{}') STRICT;
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id);
CREATE TRIGGER trg_audit_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'A auditoria não pode ser alterada.'); END;
CREATE TRIGGER trg_audit_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'A auditoria não pode ser apagada.'); END;
CREATE TABLE legacy_import (id INTEGER PRIMARY KEY CHECK (id = 1), imported_at TEXT NOT NULL, report_json TEXT NOT NULL) STRICT;
INSERT INTO schema_migrations(version) VALUES (1);
