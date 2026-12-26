BEGIN;
CREATE TABLE IF NOT EXISTS twiggy.carts (
  user_id uuid PRIMARY KEY REFERENCES twiggy.users(id) ON DELETE CASCADE,
  items jsonb NOT NULL DEFAULT '{}',
  confirmation_hash text,
  snapshot_hash text,
  expires_at timestamptz,
  second_check boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS twiggy.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES twiggy.users(id) ON DELETE CASCADE,
  receipt jsonb NOT NULL,
  placed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  cancelled_at timestamptz
);
CREATE INDEX IF NOT EXISTS orders_by_user ON twiggy.orders(user_id,placed_at DESC);
ALTER TABLE twiggy.carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE twiggy.orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON twiggy.carts,twiggy.orders FROM PUBLIC;
COMMIT;
