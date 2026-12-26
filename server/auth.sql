BEGIN;
CREATE TABLE IF NOT EXISTS twiggy.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  password_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((email IS NULL) = (password_hash IS NULL))
);
CREATE TABLE IF NOT EXISTS twiggy.profiles (
  user_id uuid PRIMARY KEY REFERENCES twiggy.users(id) ON DELETE CASCADE,
  city text NOT NULL,
  address text NOT NULL DEFAULT '',
  diet text NOT NULL CHECK (diet IN ('veg','nonveg','eggetarian','jain')),
  allergens text[] NOT NULL,
  budget integer NOT NULL CHECK (budget > 0)
);
CREATE TABLE IF NOT EXISTS twiggy.sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES twiggy.users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON twiggy.sessions(user_id);
ALTER TABLE twiggy.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE twiggy.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE twiggy.sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON twiggy.users, twiggy.sessions, twiggy.profiles FROM PUBLIC;
ALTER TABLE twiggy.profiles ADD COLUMN IF NOT EXISTS delivery jsonb;
COMMIT;
