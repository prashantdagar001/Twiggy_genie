import type { Db } from './db/db.ts';
import { Catalogue } from './domain/catalogue.ts';
import { Orders } from './domain/orders.ts';
import { Users } from './domain/users.ts';

export const createServices = (db: Db) => ({ db, users: new Users(db), catalogue: new Catalogue(db), orders: new Orders(db) });
export type Services = ReturnType<typeof createServices>;
