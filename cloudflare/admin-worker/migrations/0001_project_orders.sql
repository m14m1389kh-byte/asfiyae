CREATE TABLE IF NOT EXISTS project_orders (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  phone_e164 TEXT NOT NULL,
  social_platform TEXT NOT NULL,
  social_handle TEXT NOT NULL,
  project_type TEXT NOT NULL,
  format_kind TEXT NOT NULL,
  format_value TEXT NOT NULL,
  custom_width REAL,
  custom_height REAL,
  custom_unit TEXT,
  description TEXT NOT NULL,
  budget TEXT NOT NULL,
  deadline TEXT NOT NULL,
  reference_url TEXT,
  privacy_accepted_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','reviewing','contact_needed','accepted','completed','rejected')),
  internal_note TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS project_orders_created_at ON project_orders(created_at DESC);
CREATE INDEX IF NOT EXISTS project_orders_status_created_at ON project_orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS project_orders_ip_created_at ON project_orders(ip_hash, created_at DESC);