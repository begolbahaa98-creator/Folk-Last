-- Al-Rally (الرالي — ورشة الفلك) — Neon PostgreSQL Schema
-- Safe to run repeatedly (idempotent DDL)

CREATE TABLE IF NOT EXISTS settings (
  id TEXT PRIMARY KEY,
  store_open BOOLEAN NOT NULL DEFAULT FALSE,
  event_name TEXT NOT NULL DEFAULT 'الرالي — ورشة الفلك',
  handout_point_text TEXT NOT NULL DEFAULT 'خيمة الإمداد الرئيسية',
  catalog_version INTEGER NOT NULL DEFAULT 1,
  leaderboard_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ark_progress_rule JSONB NOT NULL DEFAULT '{"missionsPerLayer":1,"includePurchases":false}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admins (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  missions_completed INTEGER NOT NULL DEFAULT 0 CHECK (missions_completed >= 0),
  purchases_completed INTEGER NOT NULL DEFAULT 0 CHECK (purchases_completed >= 0),
  last_order_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_teams_name ON teams (name);

CREATE TABLE IF NOT EXISTS team_security (
  team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  last_failed_at TIMESTAMPTZ NULL,
  lockout_until TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN ('ropes', 'poles', 'tools', 'hardware', 'other')),
  price INTEGER NOT NULL CHECK (price > 0),
  max_per_order INTEGER NOT NULL CHECK (max_per_order > 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  image_key TEXT NOT NULL DEFAULT 'default',
  image_url TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_active_sort ON products (active, sort_order ASC);

CREATE TABLE IF NOT EXISTS inventory (
  product_id TEXT PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  initial_stock INTEGER NOT NULL DEFAULT 0 CHECK (initial_stock >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id),
  team_name TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  items JSONB NOT NULL,
  total INTEGER NOT NULL CHECK (total >= 0),
  status TEXT NOT NULL CHECK (status IN ('new', 'preparing', 'delivered', 'cancelled')),
  order_number TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (team_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_orders_team_created ON orders (team_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_orders_created_desc ON orders (created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS ledger (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id),
  type TEXT NOT NULL CHECK (type IN ('initial', 'purchase', 'mission_reward', 'refund', 'manual_adjustment')),
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL,
  order_id TEXT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ledger_team_created ON ledger (team_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  actor_uid TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_created_desc ON audit_log (created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS rate_limits (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('ip', 'device')),
  key_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  lockout_until TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
