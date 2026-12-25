-- Dinheiro em centavos. Pagamento não se apaga: estorna.
ALTER TABLE professional ADD COLUMN cpf TEXT NOT NULL DEFAULT '';
ALTER TABLE professional ADD COLUMN receita_saude INTEGER NOT NULL DEFAULT 0 CHECK (receita_saude IN (0,1));
ALTER TABLE professional ADD COLUMN receita_registry TEXT NOT NULL DEFAULT '';

CREATE TABLE package (
  id TEXT PRIMARY KEY, patient_id TEXT NOT NULL REFERENCES patient(id), professional_id TEXT NOT NULL REFERENCES professional(id), procedure_id TEXT REFERENCES procedure_type(id),
  name TEXT NOT NULL, total INTEGER NOT NULL CHECK (total BETWEEN 1 AND 200), price_cents INTEGER NOT NULL CHECK (price_cents >= 0), valid_until TEXT,
  cancelled_at TEXT, cancel_reason TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_package_patient ON package(patient_id, professional_id);
CREATE TABLE package_use (appointment_id TEXT PRIMARY KEY REFERENCES appointment(id), package_id TEXT NOT NULL REFERENCES package(id), created_at TEXT NOT NULL) STRICT, WITHOUT ROWID;
CREATE INDEX idx_package_use ON package_use(package_id);

CREATE TABLE quote (
  id TEXT PRIMARY KEY, legacy_key TEXT UNIQUE, patient_id TEXT NOT NULL REFERENCES patient(id), professional_id TEXT NOT NULL REFERENCES professional(id), title TEXT NOT NULL,
  valid_until TEXT, notes TEXT NOT NULL DEFAULT '', sent_at TEXT, cancelled_at TEXT, revision INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_quote_patient ON quote(patient_id, created_at);
CREATE TABLE quote_item (
  id TEXT PRIMARY KEY, quote_id TEXT NOT NULL REFERENCES quote(id), procedure_id TEXT REFERENCES procedure_type(id), description TEXT NOT NULL, tooth TEXT NOT NULL DEFAULT '', surface TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty BETWEEN 1 AND 999), unit_cents INTEGER NOT NULL CHECK (unit_cents >= 0), discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0 AND discount_cents <= qty * unit_cents),
  decision TEXT NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending','approved','refused')), decided_at TEXT, done_at TEXT, done_by TEXT, position INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX idx_quote_item ON quote_item(quote_id, position);

CREATE TABLE charge (
  id TEXT PRIMARY KEY, legacy_key TEXT UNIQUE, patient_id TEXT REFERENCES patient(id), professional_id TEXT REFERENCES professional(id),
  appointment_id TEXT UNIQUE REFERENCES appointment(id), package_id TEXT UNIQUE REFERENCES package(id), quote_id TEXT REFERENCES quote(id), installment TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), due_date TEXT NOT NULL, competence TEXT NOT NULL,
  cancelled_at TEXT, cancel_reason TEXT, revision INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_charge_due ON charge(due_date) WHERE cancelled_at IS NULL;
CREATE INDEX idx_charge_patient ON charge(patient_id, due_date);

CREATE TABLE cash_session (
  id TEXT PRIMARY KEY, opened_by TEXT NOT NULL, opened_at TEXT NOT NULL, opening_cents INTEGER NOT NULL CHECK (opening_cents >= 0),
  closed_by TEXT, closed_at TEXT, expected_cents INTEGER, counted_cents INTEGER, notes TEXT NOT NULL DEFAULT '', CHECK ((closed_at IS NULL) = (counted_cents IS NULL))
) STRICT;
CREATE UNIQUE INDEX idx_cash_open ON cash_session((1)) WHERE closed_at IS NULL;
CREATE TRIGGER trg_cash_closed BEFORE UPDATE ON cash_session WHEN OLD.closed_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'Caixa fechado não pode ser alterado.'); END;
CREATE TABLE cash_move (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES cash_session(id), kind TEXT NOT NULL CHECK (kind IN ('in','out')), amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), reason TEXT NOT NULL, expense_id TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;

CREATE TABLE rs_export (id TEXT PRIMARY KEY, professional_id TEXT NOT NULL REFERENCES professional(id), date_from TEXT NOT NULL, date_to TEXT NOT NULL, lines INTEGER NOT NULL, total_cents INTEGER NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, undone_at TEXT) STRICT;
CREATE TABLE payment (
  id TEXT PRIMARY KEY, legacy_key TEXT UNIQUE, charge_id TEXT NOT NULL REFERENCES charge(id), amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  method TEXT NOT NULL CHECK (method IN ('cash','pix','credit','debit','transfer','boleto','insurance','other')), paid_on TEXT NOT NULL,
  payer_name TEXT NOT NULL DEFAULT '', payer_cpf TEXT NOT NULL DEFAULT '', session_id TEXT REFERENCES cash_session(id), created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  reversed_at TEXT, reversed_by TEXT, reverse_reason TEXT, reverse_session_id TEXT REFERENCES cash_session(id), rs_export_id TEXT REFERENCES rs_export(id)
) STRICT;
CREATE INDEX idx_payment_charge ON payment(charge_id);
CREATE INDEX idx_payment_day ON payment(paid_on, method);
CREATE TRIGGER trg_payment_lock BEFORE UPDATE ON payment WHEN OLD.charge_id <> NEW.charge_id OR OLD.amount_cents <> NEW.amount_cents OR OLD.method <> NEW.method OR OLD.paid_on <> NEW.paid_on OR OLD.reversed_at IS NOT NULL AND NEW.reversed_at IS NOT OLD.reversed_at
  BEGIN SELECT RAISE(ABORT, 'Pagamento registrado não pode ser alterado. Faça o estorno.'); END;
CREATE TRIGGER trg_payment_delete BEFORE DELETE ON payment BEGIN SELECT RAISE(ABORT, 'Pagamento registrado não pode ser excluído. Faça o estorno.'); END;

CREATE TABLE payout (
  id TEXT PRIMARY KEY, legacy_key TEXT UNIQUE, professional_id TEXT NOT NULL REFERENCES professional(id), date_from TEXT NOT NULL, date_to TEXT NOT NULL, base_cents INTEGER NOT NULL, rate_bp INTEGER NOT NULL, amount_cents INTEGER NOT NULL,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, cancelled_at TEXT, cancel_reason TEXT
) STRICT;
CREATE TABLE payout_item (payment_id TEXT NOT NULL REFERENCES payment(id), sign INTEGER NOT NULL CHECK (sign IN (1,-1)), payout_id TEXT NOT NULL REFERENCES payout(id), amount_cents INTEGER NOT NULL, PRIMARY KEY (payment_id, sign)) STRICT, WITHOUT ROWID;
CREATE INDEX idx_payout_item ON payout_item(payout_id);

CREATE TABLE expense (
  id TEXT PRIMARY KEY, legacy_key TEXT UNIQUE, description TEXT NOT NULL, category TEXT NOT NULL, supplier TEXT NOT NULL DEFAULT '', amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), due_date TEXT NOT NULL, competence TEXT NOT NULL,
  paid_on TEXT, method TEXT, payout_id TEXT UNIQUE REFERENCES payout(id), cancelled_at TEXT, cancel_reason TEXT, revision INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_expense_due ON expense(due_date) WHERE cancelled_at IS NULL;

CREATE TABLE stock_item (id TEXT PRIMARY KEY, legacy_id INTEGER UNIQUE, name TEXT NOT NULL, code TEXT NOT NULL DEFAULT '', unit TEXT NOT NULL DEFAULT 'un', min_milli INTEGER NOT NULL DEFAULT 0 CHECK (min_milli >= 0), active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), revision INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE UNIQUE INDEX idx_stock_code ON stock_item(code) WHERE code <> '';
-- Quantidade em milésimos. O saldo é sempre a soma dos movimentos.
CREATE TABLE stock_move (
  id TEXT PRIMARY KEY, legacy_id INTEGER UNIQUE, item_id TEXT NOT NULL REFERENCES stock_item(id), kind TEXT NOT NULL CHECK (kind IN ('in','out','adjust','use')), delta_milli INTEGER NOT NULL, lot TEXT NOT NULL DEFAULT '', expires_on TEXT,
  reason TEXT NOT NULL DEFAULT '', appointment_id TEXT REFERENCES appointment(id), created_by TEXT NOT NULL, created_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_stock_move ON stock_move(item_id, created_at);
CREATE UNIQUE INDEX idx_stock_use ON stock_move(appointment_id, item_id) WHERE appointment_id IS NOT NULL;
CREATE TRIGGER trg_stock_update BEFORE UPDATE ON stock_move BEGIN SELECT RAISE(ABORT, 'Movimento de estoque não pode ser alterado. Faça um ajuste.'); END;
CREATE TRIGGER trg_stock_delete BEFORE DELETE ON stock_move BEGIN SELECT RAISE(ABORT, 'Movimento de estoque não pode ser excluído. Faça um ajuste.'); END;
CREATE TABLE procedure_material (procedure_id TEXT NOT NULL REFERENCES procedure_type(id), item_id TEXT NOT NULL REFERENCES stock_item(id), qty_milli INTEGER NOT NULL CHECK (qty_milli > 0), PRIMARY KEY (procedure_id, item_id)) STRICT, WITHOUT ROWID;

CREATE TABLE secret (name TEXT PRIMARY KEY, sealed TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT;
CREATE TABLE invoice (
  id TEXT PRIMARY KEY, charge_id TEXT NOT NULL REFERENCES charge(id), reference TEXT NOT NULL UNIQUE, environment TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('sending','processing','issued','error','cancelled')),
  number TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '', amount_cents INTEGER NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX idx_invoice_live ON invoice(charge_id) WHERE status IN ('sending','processing','issued');
INSERT INTO schema_migrations(version) VALUES (2);
