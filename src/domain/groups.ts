import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { EventEmitter } from 'node:events';
import type { Db, Query } from '../db/db.ts';
import type { Dish, Restaurant } from './catalogue.ts';
import { DomainError } from './errors.ts';
import { conflictsFor, normaliseAllergens, type Allergen, type Diet } from './safety.ts';
import type { User } from './users.ts';

const MAX_MEMBERS = 12;
const MAX_EACH = 5;
const HOURS_OPEN = 3;

interface GroupRow { code: string; host_id: string; restaurant_id: string; status: 'open' | 'ordered' | 'closed'; order_id: string | null; expired: boolean }
interface Member { id: string; name: string; diet: Diet; allergens: Allergen[] }
export interface Guest { name: string; diet: Diet; allergens: string[] }

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const COLUMNS = 'code, host_id, restaurant_id, status, order_id, expires_at <= now() AS expired';

/** Every change to a group holds the host's cart, so it lands wholly before or after an order. */
const lockCart = (q: Query, hostId: string) => q('SELECT 1 FROM carts WHERE user_id = $1 FOR UPDATE', [hostId]);

export async function openGroup(q: Query, hostId: string): Promise<GroupRow | undefined> {
  return (await q<GroupRow>(`SELECT ${COLUMNS} FROM group_orders WHERE host_id = $1 AND status = 'open' AND expires_at > now()`, [hostId]))[0];
}

/**
 * One order that friends fill through a shared link. Their dishes join the host's cart, each checked against the limits
 * of the person who will eat it. Only the host can order, and any change by a friend invalidates the host's preview.
 */
export class Groups {
  private readonly db: Db;
  private readonly events: EventEmitter;
  constructor(db: Db, events: EventEmitter) {
    this.db = db;
    this.events = events;
  }

  // ---- Host ----

  async create(user: User, restaurantId?: string) {
    const code = await this.db.tx(async (q) => {
      await q('INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user.id]);
      const [cart] = await q<{ restaurant_id: string | null }>('SELECT restaurant_id FROM carts WHERE user_id = $1 FOR UPDATE', [user.id]);
      const wanted = restaurantId?.trim().toUpperCase() ?? cart!.restaurant_id;
      if (!wanted) throw new DomainError('NO_RESTAURANT', 'Pick a restaurant first: a group order comes from one kitchen.');
      const existing = await openGroup(q, user.id);
      if (existing?.restaurant_id === wanted) return existing.code;
      if (existing || (cart!.restaurant_id && cart!.restaurant_id !== wanted)) {
        throw new DomainError('DIFFERENT_RESTAURANT', 'Your order is already with another restaurant. Finish or empty it before starting a group order here.');
      }
      const [restaurant] = await q<Restaurant>('SELECT * FROM restaurants WHERE id = $1', [wanted]);
      if (!restaurant) throw new DomainError('RESTAURANT_NOT_FOUND', `No restaurant has id ${wanted}.`, {}, 404);
      if (!restaurant.is_open || restaurant.city !== user.city) throw new DomainError('RESTAURANT_CLOSED', `${restaurant.name} cannot deliver to you right now.`);
      await q(`UPDATE group_orders SET status = 'closed' WHERE host_id = $1 AND status = 'open'`, [user.id]); // an expired one
      const fresh = randomBytes(9).toString('base64url');
      await q('INSERT INTO group_orders (code, host_id, restaurant_id, expires_at) VALUES ($1, $2, $3, now() + make_interval(hours => $4))', [fresh, user.id, wanted, HOURS_OPEN]);
      await q('UPDATE carts SET restaurant_id = $2 WHERE user_id = $1', [user.id, wanted]);
      return fresh;
    });
    this.changed(code, user.id);
    return this.mine(user);
  }

  /** The host's open group, or null. */
  async mine(user: User) {
    const group = await openGroup(this.db.query, user.id);
    return { group: group ? { code: group.code, members: await this.people(this.db.query, group.code) } : null };
  }

  async close(user: User) {
    const [group] = await this.db.tx(async (q) => {
      await lockCart(q, user.id);
      const closed = await q<{ code: string }>(`UPDATE group_orders SET status = 'closed' WHERE host_id = $1 AND status = 'open' RETURNING code`, [user.id]);
      await q('UPDATE carts SET restaurant_id = NULL WHERE user_id = $1 AND NOT EXISTS (SELECT 1 FROM cart_items WHERE user_id = $1)', [user.id]);
      return closed;
    });
    if (group) this.changed(group.code, user.id);
  }

  async removeMember(user: User, memberId: string) {
    const [gone] = await this.db.tx(async (q) => {
      await lockCart(q, user.id);
      return q<{ code: string }>(
        `DELETE FROM group_members m USING group_orders g WHERE m.code = g.code AND g.host_id = $1 AND g.status = 'open' AND m.id::text = $2 RETURNING m.code`, [user.id, memberId]);
    });
    if (!gone) throw new DomainError('MEMBER_NOT_FOUND', 'That person is not in your group.', {}, 404);
    this.changed(gone.code, user.id);
  }

  // ---- Friends, who need no account ----

  async join(code: string, guest: Guest): Promise<string> {
    const token = randomBytes(24).toString('base64url');
    const allergens = normaliseAllergens(guest.allergens);
    const hostId = await this.whileOpen(code, async (q, group) => {
      const people = await q<{ name: string }>('SELECT name FROM group_members WHERE code = $1', [code]);
      if (people.length >= MAX_MEMBERS) throw new DomainError('GROUP_FULL', `This group already has ${MAX_MEMBERS} people.`);
      if (people.some((p) => p.name.toLowerCase() === guest.name.toLowerCase())) throw new DomainError('NAME_TAKEN', `Someone called ${guest.name} has already joined. Add an initial.`);
      await q('INSERT INTO group_members (id, code, name, diet, allergens, token_hash) VALUES ($1, $2, $3, $4, $5, $6)', [randomUUID(), code, guest.name, guest.diet, allergens, hash(token)]);
      return group.host_id;
    });
    this.changed(code, hostId);
    return token;
  }

  /** What anyone with the link sees. The host's address and everybody's allergies stay private. */
  async view(code: string, token?: string) {
    const [group] = await this.db.query<GroupRow & { host_name: string; restaurant_name: string; cuisine: string; is_open: boolean }>(
      `SELECT g.code, g.host_id, g.restaurant_id, g.status, g.order_id, g.expires_at <= now() AS expired, u.name AS host_name, r.name AS restaurant_name, r.cuisine, r.is_open
       FROM group_orders g JOIN users u ON u.id = g.host_id JOIN restaurants r ON r.id = g.restaurant_id WHERE g.code = $1`, [code]);
    if (!group) throw new DomainError('GROUP_NOT_FOUND', 'This group link does not exist. Ask your friend for a new one.', {}, 404);
    const me = token ? await this.member(this.db.query, code, token) : undefined;
    const [order] = group.order_id ? await this.db.query<{ status: string; eta_minutes: number }>('SELECT status, eta_minutes FROM orders WHERE id = $1', [group.order_id]) : [];
    const dishes = me ? await this.db.query<Dish>('SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY name, id', [group.restaurant_id]) : [];
    return {
      code, host: group.host_name.split(' ')[0]!, status: group.status === 'open' && group.expired ? 'closed' as const : group.status,
      restaurant: { restaurant_id: group.restaurant_id, name: group.restaurant_name, cuisine: group.cuisine },
      order: order ?? null,
      people: me ? await this.people(this.db.query, code) : [],
      me: me ? { id: me.id, name: me.name, diet: me.diet, allergens: me.allergens } : null,
      dishes: dishes.map((d) => {
        const blocked = conflictsFor(d, { diets: [me!.diet], allergens: me!.allergens }).map((c) => c.message);
        return { dish_id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, spice_level: d.spice_level, allergens: d.allergens, can_order: !blocked.length, blocked_reasons: blocked };
      }),
    };
  }

  /** Sets how many of a dish this friend wants; 0 removes it. */
  async setItem(code: string, token: string, dishId: string, quantity: number) {
    const hostId = await this.whileOpen(code, async (q, group) => {
      const me = await this.member(q, code, token);
      if (!me) throw new DomainError('NOT_A_MEMBER', 'Join the group first.', {}, 401);
      const [dish] = await q<Dish>('SELECT * FROM dishes WHERE id = $1 AND restaurant_id = $2', [dishId, group.restaurant_id]);
      if (!dish) throw new DomainError('DISH_NOT_FOUND', 'That dish is not on this menu.', {}, 404);
      const [conflict] = conflictsFor(dish, { diets: [me.diet], allergens: me.allergens });
      if (conflict && quantity > 0) throw new DomainError(conflict.code, `${dish.name} was not added: it ${conflict.message}.`, { dish_id: dish.id });
      if (quantity > MAX_EACH) throw new DomainError('QUANTITY_LIMIT', `Each person can add at most ${MAX_EACH} of a dish.`);
      if (quantity > 0) {
        await q('INSERT INTO group_items (member_id, dish_id, quantity) VALUES ($1, $2, $3) ON CONFLICT (member_id, dish_id) DO UPDATE SET quantity = $3', [me.id, dish.id, quantity]);
      } else {
        await q('DELETE FROM group_items WHERE member_id = $1 AND dish_id = $2', [me.id, dish.id]);
      }
      return group.host_id;
    });
    this.changed(code, hostId);
    return this.view(code, token);
  }

  /** The host whose group and orders a friend may follow. */
  async hostOf(code: string): Promise<string | undefined> {
    return (await this.db.query<{ host_id: string }>('SELECT host_id FROM group_orders WHERE code = $1', [code]))[0]?.host_id;
  }

  // ---- Internals ----

  private whileOpen<T>(code: string, work: (q: Query, group: GroupRow) => Promise<T>): Promise<T> {
    return this.db.tx(async (q) => {
      const [found] = await q<{ host_id: string }>('SELECT host_id FROM group_orders WHERE code = $1', [code]);
      if (!found) throw new DomainError('GROUP_NOT_FOUND', 'This group link does not exist. Ask your friend for a new one.', {}, 404);
      await lockCart(q, found.host_id);
      const [group] = await q<GroupRow>(`SELECT ${COLUMNS} FROM group_orders WHERE code = $1`, [code]);
      if (group!.status !== 'open' || group!.expired) throw new DomainError('GROUP_CLOSED', group!.status === 'ordered' ? 'This order has already been placed.' : 'This group order is closed.', {}, 409);
      return work(q, group!);
    });
  }

  private async member(q: Query, code: string, token: string): Promise<Member | undefined> {
    return (await q<Member>('SELECT id, name, diet, allergens FROM group_members WHERE code = $1 AND token_hash = $2', [code, hash(token)]))[0];
  }

  private async people(q: Query, code: string) {
    const members = await q<{ id: string; name: string }>('SELECT id, name FROM group_members WHERE code = $1 ORDER BY joined_at, id', [code]);
    const items = await q<{ member_id: string; dish_id: string; name: string; price: number; quantity: number }>(
      'SELECT i.member_id, d.id AS dish_id, d.name, d.price, i.quantity FROM group_items i JOIN group_members m ON m.id = i.member_id JOIN dishes d ON d.id = i.dish_id WHERE m.code = $1 ORDER BY d.name, d.id', [code]);
    return members.map((m) => {
      const own = items.filter((i) => i.member_id === m.id);
      return { ...m, items: own.map(({ member_id: _, ...item }) => item), total: own.reduce((sum, i) => sum + i.price * i.quantity, 0) };
    });
  }

  private changed(code: string, hostId: string) {
    this.events.emit('group', { code, hostId });
  }
}
