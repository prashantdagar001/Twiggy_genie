CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY,
  email         text UNIQUE,
  password_hash text,
  name          text NOT NULL,
  city          text NOT NULL,
  address       text NOT NULL,
  lat           double precision NOT NULL,
  lng           double precision NOT NULL,
  diet          text NOT NULL CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
  allergens     text[] NOT NULL DEFAULT '{}',
  budget        integer CHECK (budget > 0),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- google_sub is Google's permanent id for a person; an account that has one has a verified email.
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub text UNIQUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone text;

-- Only a SHA-256 of each bearer token is stored.
CREATE TABLE IF NOT EXISTS tokens (
  hash       text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('session', 'mcp', 'eval')),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS tokens_user ON tokens(user_id);

CREATE TABLE IF NOT EXISTS restaurants (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  city        text NOT NULL,
  cuisine     text NOT NULL,
  description text NOT NULL,
  lat         double precision NOT NULL,
  lng         double precision NOT NULL,
  rating      double precision NOT NULL,
  open_hours  text NOT NULL,
  is_open     boolean NOT NULL,
  price_band  integer NOT NULL
);
CREATE INDEX IF NOT EXISTS restaurants_city ON restaurants(city);

CREATE TABLE IF NOT EXISTS dishes (
  id            text PRIMARY KEY,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  name          text NOT NULL,
  veg_type      text NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
  jain_friendly boolean NOT NULL,
  spice_level   integer NOT NULL,
  allergens     text[] NOT NULL,
  price         integer NOT NULL CHECK (price > 0),
  prep_minutes  integer NOT NULL,
  rating        double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes(restaurant_id);

-- avoid_allergens and diet are limits stated for this order only. They tighten the profile, never loosen it.
CREATE TABLE IF NOT EXISTS carts (
  user_id         uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id   text REFERENCES restaurants(id),
  avoid_allergens text[] NOT NULL DEFAULT '{}',
  diet            text
);

CREATE TABLE IF NOT EXISTS cart_items (
  user_id  uuid NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id  text NOT NULL REFERENCES dishes(id),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE IF NOT EXISTS confirmations (
  id         text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_hash  text NOT NULL,
  total      integer NOT NULL,
  stage      integer NOT NULL CHECK (stage IN (1, 2)),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);
CREATE INDEX IF NOT EXISTS confirmations_user ON confirmations(user_id);

CREATE TABLE IF NOT EXISTS orders (
  id              text PRIMARY KEY,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id   text NOT NULL REFERENCES restaurants(id),
  confirmation_id text NOT NULL UNIQUE REFERENCES confirmations(id),
  total           integer NOT NULL,
  eta_minutes     integer NOT NULL,
  address         text NOT NULL,
  status          text NOT NULL,
  placed_at       timestamptz NOT NULL DEFAULT now(),
  next_at         timestamptz
);
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS orders_due ON orders(next_at) WHERE next_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS order_items (
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id  text NOT NULL REFERENCES dishes(id),
  name     text NOT NULL,
  price    integer NOT NULL,
  quantity integer NOT NULL,
  PRIMARY KEY (order_id, dish_id)
);

CREATE TABLE IF NOT EXISTS order_events (
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status   text NOT NULL,
  at       timestamptz NOT NULL,
  PRIMARY KEY (order_id, status)
);

CREATE TABLE IF NOT EXISTS favourites (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dish_id text NOT NULL REFERENCES dishes(id),
  PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE IF NOT EXISTS chats (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  messages   jsonb NOT NULL DEFAULT '[]',
  state      jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A shared order that friends fill through a link. Their dishes are read as part of the host's cart while it is open.
CREATE TABLE IF NOT EXISTS group_orders (
  code          text PRIMARY KEY,
  host_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'ordered', 'closed')),
  order_id      text REFERENCES orders(id) ON DELETE SET NULL,
  expires_at    timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS group_orders_one_open ON group_orders(host_id) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS group_members (
  id         uuid PRIMARY KEY,
  code       text NOT NULL REFERENCES group_orders(code) ON DELETE CASCADE,
  name       text NOT NULL,
  diet       text NOT NULL CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
  allergens  text[] NOT NULL DEFAULT '{}',
  token_hash text NOT NULL,
  joined_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS group_members_code ON group_members(code);

CREATE TABLE IF NOT EXISTS group_items (
  member_id uuid NOT NULL REFERENCES group_members(id) ON DELETE CASCADE,
  dish_id   text NOT NULL REFERENCES dishes(id),
  quantity  integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (member_id, dish_id)
);
