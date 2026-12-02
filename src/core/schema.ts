import type { DB } from './db';

export const SCHEMA_VERSION = 2;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  first_name TEXT NOT NULL, last_name TEXT NOT NULL, company_name TEXT,
  email TEXT NOT NULL UNIQUE, phone TEXT,
  role TEXT NOT NULL DEFAULT 'Property manager',
  password_hash TEXT, password_salt TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login TEXT, created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS gl_accounts (
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('Asset','Liability','Equity','Income','Expense')),
  subtype TEXT,
  description TEXT,
  is_bank INTEGER NOT NULL DEFAULT 0,
  is_system TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  bank_name TEXT, account_last4 TEXT, routing_number TEXT, bank_account_type TEXT,
  check_next INTEGER DEFAULT 1001
);

CREATE TABLE IF NOT EXISTS rental_owners (
  id INTEGER PRIMARY KEY,
  first_name TEXT, last_name TEXT, company_name TEXT, is_company INTEGER DEFAULT 0,
  email TEXT, alt_email TEXT, phone TEXT, alt_phone TEXT,
  address1 TEXT, address2 TEXT, city TEXT, state TEXT, zip TEXT, country TEXT DEFAULT 'United States',
  tax_id TEXT, management_agreement_start TEXT, management_agreement_end TEXT,
  notes TEXT, created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS properties (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Residential' CHECK (category IN ('Residential','Commercial','Association')),
  subtype TEXT,
  address1 TEXT, address2 TEXT, city TEXT, state TEXT, zip TEXT, country TEXT DEFAULT 'United States',
  year_built INTEGER,
  operating_account_id INTEGER REFERENCES gl_accounts(id),
  deposit_account_id INTEGER REFERENCES gl_accounts(id),
  reserve_cents INTEGER DEFAULT 0,
  manager_user_id INTEGER REFERENCES users(id),
  management_fee_pct REAL DEFAULT 0,
  management_fee_min_cents INTEGER DEFAULT 0,
  description TEXT, amenities TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  -- associations
  fiscal_year_end TEXT, dues_cents INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS property_owners (
  id INTEGER PRIMARY KEY,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  owner_id INTEGER NOT NULL REFERENCES rental_owners(id) ON DELETE CASCADE,
  ownership_pct REAL NOT NULL DEFAULT 100,
  is_primary INTEGER DEFAULT 1,
  UNIQUE(property_id, owner_id)
);

CREATE TABLE IF NOT EXISTS units (
  id INTEGER PRIMARY KEY,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  unit_number TEXT NOT NULL,
  beds REAL, baths REAL, sqft INTEGER,
  market_rent_cents INTEGER DEFAULT 0,
  address1 TEXT, description TEXT, features TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Tenants, applicants, association owners, prospects
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'Tenant',
  first_name TEXT, last_name TEXT, company_name TEXT,
  email TEXT, alt_email TEXT, phone TEXT, alt_phone TEXT,
  address1 TEXT, address2 TEXT, city TEXT, state TEXT, zip TEXT,
  date_of_birth TEXT, ssn_last4 TEXT,
  emergency_name TEXT, emergency_phone TEXT,
  vehicles TEXT, pets TEXT,
  notes TEXT, created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS leases (
  id INTEGER PRIMARY KEY,
  unit_id INTEGER NOT NULL REFERENCES units(id),
  lease_type TEXT NOT NULL DEFAULT 'Fixed' CHECK (lease_type IN ('Fixed','Fixed w/rollover','At-will')),
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Draft','Future','Active','Past')),
  start_date TEXT NOT NULL, end_date TEXT,
  rent_cents INTEGER NOT NULL DEFAULT 0,
  rent_due_day INTEGER NOT NULL DEFAULT 1,
  deposit_cents INTEGER NOT NULL DEFAULT 0,
  notice_date TEXT, move_out_date TEXT, move_in_date TEXT,
  renewed_from_id INTEGER REFERENCES leases(id),
  renewal_status TEXT,
  late_fee_exempt INTEGER DEFAULT 0,
  signed INTEGER DEFAULT 0,
  terms TEXT,
  insurance_required INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS lease_tenants (
  id INTEGER PRIMARY KEY,
  lease_id INTEGER NOT NULL REFERENCES leases(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  role TEXT DEFAULT 'Tenant',
  UNIQUE(lease_id, contact_id)
);

-- Recurring charges on leases / ownership accounts, and recurring bills
CREATE TABLE IF NOT EXISTS recurring (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('Charge','Credit','Bill','JournalEntry')),
  lease_id INTEGER REFERENCES leases(id) ON DELETE CASCADE,
  ownership_account_id INTEGER REFERENCES ownership_accounts(id) ON DELETE CASCADE,
  vendor_id INTEGER REFERENCES vendors(id),
  property_id INTEGER REFERENCES properties(id),
  unit_id INTEGER REFERENCES units(id),
  gl_account_id INTEGER NOT NULL REFERENCES gl_accounts(id),
  amount_cents INTEGER NOT NULL,
  memo TEXT,
  frequency TEXT NOT NULL DEFAULT 'Monthly' CHECK (frequency IN ('Weekly','Every two weeks','Monthly','Quarterly','Every six months','Yearly','One time')),
  next_date TEXT NOT NULL,
  end_date TEXT,
  post_days_in_advance INTEGER DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_rent INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS vendors (
  id INTEGER PRIMARY KEY,
  company_name TEXT, first_name TEXT, last_name TEXT,
  category TEXT,
  email TEXT, phone TEXT, alt_phone TEXT, website TEXT,
  address1 TEXT, address2 TEXT, city TEXT, state TEXT, zip TEXT,
  tax_id TEXT, is_1099 INTEGER DEFAULT 0,
  insurance_provider TEXT, insurance_policy TEXT, insurance_expiration TEXT,
  default_gl_account_id INTEGER REFERENCES gl_accounts(id),
  account_number TEXT,
  notes TEXT, is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Associations: ownership accounts link association owners to units
CREATE TABLE IF NOT EXISTS ownership_accounts (
  id INTEGER PRIMARY KEY,
  unit_id INTEGER NOT NULL REFERENCES units(id),
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Past')),
  date_of_purchase TEXT, date_of_sale TEXT,
  dues_cents INTEGER DEFAULT 0,
  is_occupied_by_owner INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS ownership_account_owners (
  id INTEGER PRIMARY KEY,
  ownership_account_id INTEGER NOT NULL REFERENCES ownership_accounts(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  is_board_member INTEGER DEFAULT 0, board_position TEXT,
  UNIQUE(ownership_account_id, contact_id)
);
CREATE TABLE IF NOT EXISTS violations (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'Violation' CHECK (kind IN ('Violation','Architectural request')),
  property_id INTEGER NOT NULL REFERENCES properties(id),
  unit_id INTEGER REFERENCES units(id),
  ownership_account_id INTEGER REFERENCES ownership_accounts(id),
  category TEXT, title TEXT NOT NULL, description TEXT,
  status TEXT NOT NULL DEFAULT 'Open',
  stage TEXT,
  reported_date TEXT, due_date TEXT, resolved_date TEXT,
  fine_cents INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Double-entry ledger
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,
  date TEXT NOT NULL,
  due_date TEXT,
  memo TEXT,
  reference TEXT,
  total_cents INTEGER NOT NULL DEFAULT 0,
  lease_id INTEGER REFERENCES leases(id),
  ownership_account_id INTEGER REFERENCES ownership_accounts(id),
  vendor_id INTEGER REFERENCES vendors(id),
  owner_id INTEGER REFERENCES rental_owners(id),
  contact_id INTEGER REFERENCES contacts(id),
  bank_account_id INTEGER REFERENCES gl_accounts(id),
  payment_method TEXT,
  deposit_id INTEGER REFERENCES transactions(id),
  status TEXT,
  work_order_id INTEGER,
  recurring_id INTEGER,
  is_void INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_txn_lease ON transactions(lease_id);
CREATE INDEX IF NOT EXISTS ix_txn_vendor ON transactions(vendor_id);
CREATE INDEX IF NOT EXISTS ix_txn_date ON transactions(date);

CREATE TABLE IF NOT EXISTS transaction_lines (
  id INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  gl_account_id INTEGER NOT NULL REFERENCES gl_accounts(id),
  property_id INTEGER REFERENCES properties(id),
  unit_id INTEGER REFERENCES units(id),
  amount_cents INTEGER NOT NULL, -- debit positive, credit negative
  memo TEXT,
  cleared INTEGER NOT NULL DEFAULT 0,
  reconciliation_id INTEGER REFERENCES reconciliations(id)
);
CREATE INDEX IF NOT EXISTS ix_lines_txn ON transaction_lines(transaction_id);
CREATE INDEX IF NOT EXISTS ix_lines_acct ON transaction_lines(gl_account_id);
CREATE INDEX IF NOT EXISTS ix_lines_prop ON transaction_lines(property_id);

CREATE TABLE IF NOT EXISTS bill_payments (
  id INTEGER PRIMARY KEY,
  bill_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  payment_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reconciliations (
  id INTEGER PRIMARY KEY,
  bank_account_id INTEGER NOT NULL REFERENCES gl_accounts(id),
  statement_date TEXT NOT NULL,
  statement_ending_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'In progress',
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS late_fee_log (
  id INTEGER PRIMARY KEY,
  lease_id INTEGER NOT NULL, period TEXT NOT NULL, transaction_id INTEGER,
  UNIQUE(lease_id, period)
);

CREATE TABLE IF NOT EXISTS budgets (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  property_id INTEGER REFERENCES properties(id),
  fiscal_year INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS budget_lines (
  id INTEGER PRIMARY KEY,
  budget_id INTEGER NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  gl_account_id INTEGER NOT NULL REFERENCES gl_accounts(id),
  month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  amount_cents INTEGER NOT NULL DEFAULT 0,
  UNIQUE(budget_id, gl_account_id, month)
);

-- Leasing
CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY,
  unit_id INTEGER NOT NULL UNIQUE REFERENCES units(id) ON DELETE CASCADE,
  rent_cents INTEGER, deposit_cents INTEGER,
  available_date TEXT, listed_date TEXT,
  lease_terms TEXT, title TEXT, description TEXT,
  pets_allowed TEXT, contact_name TEXT, contact_phone TEXT, contact_email TEXT,
  is_published INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS applicants (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  unit_id INTEGER REFERENCES units(id),
  status TEXT NOT NULL DEFAULT 'New' CHECK (status IN ('New','Undecided','Approved','Rejected','Cancelled','Converted')),
  application_date TEXT,
  desired_move_in TEXT,
  employer TEXT, monthly_income_cents INTEGER,
  current_address TEXT, current_landlord TEXT, current_landlord_phone TEXT, current_rent_cents INTEGER,
  screening_status TEXT DEFAULT 'Not started', credit_score INTEGER, background_result TEXT,
  application_fee_cents INTEGER DEFAULT 0, application_fee_paid INTEGER DEFAULT 0,
  group_id INTEGER, notes TEXT, decision_date TEXT, lease_id INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Tasks and maintenance
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  task_type TEXT NOT NULL DEFAULT 'To do' CHECK (task_type IN ('To do','Resident request','Rental owner request','Contact request')),
  category TEXT,
  subject TEXT NOT NULL,
  description TEXT,
  property_id INTEGER REFERENCES properties(id),
  unit_id INTEGER REFERENCES units(id),
  requested_by_contact_id INTEGER REFERENCES contacts(id),
  requested_by_owner_id INTEGER REFERENCES rental_owners(id),
  assigned_user_id INTEGER REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'New' CHECK (status IN ('New','In progress','Completed','Deferred','Closed')),
  priority TEXT NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Low','Normal','High')),
  due_date TEXT,
  recurrence TEXT,
  entry_permission TEXT, has_pets INTEGER,
  completed_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS task_history (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id INTEGER, message TEXT, status TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS work_orders (
  id INTEGER PRIMARY KEY,
  task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  vendor_id INTEGER REFERENCES vendors(id),
  property_id INTEGER REFERENCES properties(id),
  unit_id INTEGER REFERENCES units(id),
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'New' CHECK (status IN ('New','In progress','Completed','Deferred','Closed','Cancelled')),
  priority TEXT NOT NULL DEFAULT 'Normal',
  due_date TEXT, scheduled_date TEXT,
  entry_allowed TEXT, entry_notes TEXT,
  vendor_notes TEXT,
  invoice_number TEXT,
  bill_id INTEGER REFERENCES transactions(id),
  completed_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS work_order_parts (
  id INTEGER PRIMARY KEY,
  work_order_id INTEGER NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  description TEXT, quantity REAL DEFAULT 1, unit_price_cents INTEGER DEFAULT 0,
  gl_account_id INTEGER REFERENCES gl_accounts(id)
);

CREATE TABLE IF NOT EXISTS inspections (
  id INTEGER PRIMARY KEY,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  unit_id INTEGER REFERENCES units(id),
  lease_id INTEGER REFERENCES leases(id),
  inspection_type TEXT NOT NULL DEFAULT 'Routine',
  status TEXT NOT NULL DEFAULT 'Scheduled',
  scheduled_date TEXT, completed_date TEXT,
  inspector_user_id INTEGER REFERENCES users(id),
  items TEXT, -- JSON [{area, item, condition, notes}]
  summary TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Communication
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY,
  subject TEXT NOT NULL, body TEXT,
  property_ids TEXT, -- JSON array, empty = all
  audience TEXT DEFAULT 'Residents',
  posted_date TEXT, expiration_date TEXT,
  created_by INTEGER, created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'Email' CHECK (kind IN ('Email','Letter','Text')),
  name TEXT NOT NULL, subject TEXT, body TEXT, category TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  channel TEXT NOT NULL DEFAULT 'Email' CHECK (channel IN ('Email','Letter','Text','Phone')),
  direction TEXT DEFAULT 'Outgoing',
  subject TEXT, body TEXT,
  recipient_type TEXT, recipient_id INTEGER, recipient_name TEXT, recipient_address TEXT,
  status TEXT DEFAULT 'Logged',
  error TEXT,
  sent_by INTEGER,
  sent_at TEXT DEFAULT (datetime('now'))
);

-- Files & notes
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL, file_name TEXT NOT NULL, mime_type TEXT, size_bytes INTEGER,
  category TEXT DEFAULT 'Uncategorized',
  entity_type TEXT, entity_id INTEGER,
  description TEXT, storage_key TEXT NOT NULL,
  uploaded_by INTEGER, created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL, entity_id INTEGER NOT NULL,
  body TEXT NOT NULL, user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
-- Renters insurance policies held by residents on a lease
CREATE TABLE IF NOT EXISTS insurance_policies (
  id INTEGER PRIMARY KEY,
  lease_id INTEGER NOT NULL REFERENCES leases(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'Third party' CHECK (source IN ('MSI','Third party')),
  provider TEXT, policy_number TEXT,
  liability_cents INTEGER,
  effective_date TEXT, expiration_date TEXT,
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_policy_lease ON insurance_policies(lease_id);

-- Bank feed: imported bank statement lines waiting to be matched to the ledger
CREATE TABLE IF NOT EXISTS bank_transactions (
  id INTEGER PRIMARY KEY,
  bank_account_id INTEGER NOT NULL REFERENCES gl_accounts(id),
  date TEXT NOT NULL,
  description TEXT,
  reference TEXT,
  amount_cents INTEGER NOT NULL, -- positive = money in, negative = money out
  status TEXT NOT NULL DEFAULT 'Unmatched' CHECK (status IN ('Unmatched','Matched','Excluded')),
  transaction_id INTEGER REFERENCES transactions(id),
  import_key TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_banktxn_status ON bank_transactions(bank_account_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS ux_banktxn_import ON bank_transactions(bank_account_id, import_key);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  user_id INTEGER, action TEXT, entity_type TEXT, entity_id INTEGER, detail TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
`;

export function migrate(db: DB) {
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const v = Number(db.value("SELECT value FROM meta WHERE key='schema_version'") ?? 0);
  // v2: renters insurance flag on leases (tables above are created by CREATE IF NOT EXISTS)
  const leaseCols = db.all<{ name: string }>('PRAGMA table_info(leases)').map((c) => c.name);
  if (!leaseCols.includes('insurance_required')) db.exec('ALTER TABLE leases ADD COLUMN insurance_required INTEGER NOT NULL DEFAULT 0');
  if (v < SCHEMA_VERSION) {
    db.run("INSERT OR REPLACE INTO meta(key,value) VALUES('schema_version',?)", [String(SCHEMA_VERSION)]);
  }
}
