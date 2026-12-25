import { readFileSync } from 'node:fs';
import type { Db } from './db.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** Creates tables and loads the dataset. Safe to run on every start. */
export async function setupDatabase(db: Db): Promise<void> {
  await db.exec(read('./schema.sql'));
  // jsonb_to_recordset loads each file in one statement; ids are kept exactly as supplied.
  await db.query(
    `INSERT INTO restaurants
     SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(id text, name text, city text, cuisine text, description text,
       lat float8, lng float8, rating float8, open_hours text, is_open boolean, price_band int)
     ON CONFLICT (id) DO NOTHING`,
    [read('../../data/restaurants.json')],
  );
  await db.query(
    `INSERT INTO dishes
     SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level,
       ARRAY(SELECT jsonb_array_elements_text(d.allergens)), d.price, d.prep_minutes, d.rating
     FROM jsonb_to_recordset($1::jsonb) AS d(id text, restaurant_id text, name text, veg_type text, jain_friendly boolean,
       spice_level int, allergens jsonb, price int, prep_minutes int, rating float8)
     ON CONFLICT (id) DO NOTHING`,
    [read('../../data/dishes.json')],
  );
}
