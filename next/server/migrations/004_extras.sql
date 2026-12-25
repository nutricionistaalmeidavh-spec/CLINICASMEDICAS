-- Convênios (TISS), pedidos de horário pela internet, WhatsApp e acesso de fora.
ALTER TABLE professional ADD COLUMN council_uf TEXT NOT NULL DEFAULT '';
ALTER TABLE professional ADD COLUMN cbo TEXT NOT NULL DEFAULT '';
ALTER TABLE professional ADD COLUMN online_booking INTEGER NOT NULL DEFAULT 0 CHECK (online_booking IN (0,1));
ALTER TABLE procedure_type ADD COLUMN tuss TEXT NOT NULL DEFAULT '';
CREATE TABLE insurer (id TEXT PRIMARY KEY, legacy_id INTEGER UNIQUE, name TEXT NOT NULL, ans TEXT NOT NULL DEFAULT '', provider_code TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), revision INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE patient_insurance (patient_id TEXT PRIMARY KEY REFERENCES patient(id), insurer_id TEXT NOT NULL REFERENCES insurer(id), card TEXT NOT NULL, valid_until TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE tiss_batch (id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE, insurer_id TEXT NOT NULL REFERENCES insurer(id), kind TEXT NOT NULL, guides INTEGER NOT NULL, total_cents INTEGER NOT NULL, xml_sealed TEXT NOT NULL, protocol TEXT NOT NULL DEFAULT '', undone_at TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;
CREATE TABLE tiss_guide (id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE, insurer_id TEXT NOT NULL REFERENCES insurer(id), patient_id TEXT NOT NULL REFERENCES patient(id), professional_id TEXT NOT NULL REFERENCES professional(id), appointment_id TEXT UNIQUE REFERENCES appointment(id), charge_id TEXT NOT NULL REFERENCES charge(id),
  kind TEXT NOT NULL CHECK (kind IN ('consulta','sadt')), done_on TEXT NOT NULL, code TEXT NOT NULL, description TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), card TEXT NOT NULL, auth TEXT NOT NULL DEFAULT '', visit_type TEXT NOT NULL DEFAULT '1', batch_id TEXT REFERENCES tiss_batch(id), paid_cents INTEGER, denied_reason TEXT NOT NULL DEFAULT '', settled_at TEXT, cancelled_at TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;
CREATE INDEX idx_guide_open ON tiss_guide(insurer_id, batch_id);
CREATE TABLE booking_request (id TEXT PRIMARY KEY, name TEXT NOT NULL, mobile TEXT NOT NULL, birth_date TEXT, professional_id TEXT NOT NULL REFERENCES professional(id), date TEXT NOT NULL, start_min INTEGER NOT NULL, duration INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','refused')), appointment_id TEXT REFERENCES appointment(id), decided_by TEXT, decided_at TEXT, created_at TEXT NOT NULL) STRICT;
CREATE INDEX idx_booking ON booking_request(status, date);
ALTER TABLE patient ADD COLUMN wa_opt_in TEXT;
CREATE TABLE message (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL REFERENCES patient(id), appointment_id TEXT REFERENCES appointment(id), kind TEXT NOT NULL, phone TEXT NOT NULL, wa_id TEXT UNIQUE, status TEXT NOT NULL CHECK (status IN ('sending','sent','delivered','read','failed')), error TEXT NOT NULL DEFAULT '', answer TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT;
CREATE UNIQUE INDEX idx_message_once ON message(appointment_id, kind) WHERE appointment_id IS NOT NULL AND status <> 'failed';
ALTER TABLE operator_account ADD COLUMN totp_sealed TEXT;
ALTER TABLE operator_account ADD COLUMN totp_last INTEGER NOT NULL DEFAULT 0;
ALTER TABLE operator_account ADD COLUMN remote INTEGER NOT NULL DEFAULT 0 CHECK (remote IN (0,1));
INSERT INTO schema_migrations(version) VALUES (4);
