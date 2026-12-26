import type { Db } from './db/db.ts';
import { Catalogue } from './domain/catalogue.ts';
import { Groups } from './domain/groups.ts';
import { Orders } from './domain/orders.ts';
import { Users } from './domain/users.ts';

export const createServices = (db: Db) => {
  const orders = new Orders(db);
  return { db, users: new Users(db), catalogue: new Catalogue(db), orders, groups: new Groups(db, orders.events) };
};
export type Services = ReturnType<typeof createServices>;
