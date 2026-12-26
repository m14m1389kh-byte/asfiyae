ALTER TABLE project_orders ADD COLUMN user_id TEXT;
CREATE INDEX IF NOT EXISTS project_orders_user_created ON project_orders(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS customer_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS customer_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES customer_users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS customer_sessions_user ON customer_sessions(user_id);
CREATE TABLE IF NOT EXISTS customer_favorites (
  user_id TEXT NOT NULL REFERENCES customer_users(id) ON DELETE CASCADE,
  work_slug TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(user_id, work_slug)
);
CREATE TABLE IF NOT EXISTS support_threads (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES customer_users(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','waiting','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_message_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS support_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES support_threads(id) ON DELETE CASCADE,
  sender_type TEXT NOT NULL CHECK(sender_type IN ('user','admin')),
  sender_label TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS support_threads_user_updated ON support_threads(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS support_messages_thread_created ON support_messages(thread_id, created_at ASC);

CREATE TABLE IF NOT EXISTS customer_auth_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('login','register')),
  attempted_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS customer_auth_attempts_key_time ON customer_auth_attempts(attempt_key,kind,attempted_at);
