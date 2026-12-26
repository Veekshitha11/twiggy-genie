CREATE SCHEMA IF NOT EXISTS twiggy;
REVOKE ALL ON SCHEMA twiggy FROM PUBLIC;

CREATE TABLE IF NOT EXISTS twiggy.restaurants (
  id text PRIMARY KEY,
  name text NOT NULL,
  city text NOT NULL,
  cuisine text NOT NULL,
  description text NOT NULL,
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  rating numeric NOT NULL CHECK (rating BETWEEN 0 AND 5),
  open_hours text NOT NULL,
  is_open boolean NOT NULL,
  price_band integer NOT NULL CHECK (price_band BETWEEN 1 AND 4)
);
CREATE TABLE IF NOT EXISTS twiggy.dishes (
  id text PRIMARY KEY,
  restaurant_id text NOT NULL REFERENCES twiggy.restaurants(id),
  name text NOT NULL,
  veg_type text NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')),
  jain_friendly boolean NOT NULL,
  spice_level integer NOT NULL CHECK (spice_level BETWEEN 0 AND 5),
  allergens text[] NOT NULL,
  price integer NOT NULL CHECK (price > 0),
  prep_minutes integer NOT NULL CHECK (prep_minutes > 0),
  rating numeric NOT NULL CHECK (rating BETWEEN 0 AND 5)
);
CREATE INDEX IF NOT EXISTS restaurants_city ON twiggy.restaurants(city);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON twiggy.dishes(restaurant_id);
ALTER TABLE twiggy.restaurants ENABLE ROW LEVEL SECURITY;
ALTER TABLE twiggy.dishes ENABLE ROW LEVEL SECURITY;
