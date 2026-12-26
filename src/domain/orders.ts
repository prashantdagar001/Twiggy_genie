import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { config, HIGH_VALUE_LIMIT } from '../config.ts';
import type { Db, Query } from '../db/db.ts';
import { limitsFor, type Dish, type Restaurant } from './catalogue.ts';
import { DomainError } from './errors.ts';
import { travelMinutes } from './geo.ts';
import { openGroup } from './groups.ts';
import { conflictsFor, normaliseAllergens, type Allergen, type Diet } from './safety.ts';
import type { User } from './users.ts';

export const MAX_QUANTITY = 20;
const rupees = (amount: number) => `₹${amount.toLocaleString('en-IN')}`;

/** Seconds an order spends in each state at SIM_SPEED=1. */
const LIFECYCLE = [
  { status: 'PLACED', next: 'ACCEPTED', seconds: 20 },
  { status: 'ACCEPTED', next: 'PREPARING', seconds: 30 },
  { status: 'PREPARING', next: 'OUT_FOR_DELIVERY', seconds: 60 },
  { status: 'OUT_FOR_DELIVERY', next: 'DELIVERED', seconds: 70 },
] as const;
const CANCELLABLE = ['PLACED', 'ACCEPTED'];

export interface CartLimits { diet?: Diet; avoid_allergens?: string[] }

/** The host's own dishes, then those friends added to an open group order, with the limits of the friend who will eat them. */
const LINES = `
  SELECT dish_id, quantity, NULL AS person, NULL AS person_diet, NULL::text[] AS person_allergens FROM cart_items WHERE user_id = $1
  UNION ALL
  SELECT i.dish_id, i.quantity, m.name, m.diet, m.allergens FROM group_orders g JOIN group_members m ON m.code = g.code JOIN group_items i ON i.member_id = m.id
  WHERE g.host_id = $1 AND g.status = 'open' AND g.expires_at > now()`;

type Line = Dish & { quantity: number; person: string | null; person_diet: Diet | null; person_allergens: Allergen[] | null };
interface CartRow { restaurant_id: string | null; avoid_allergens: string[]; diet: Diet | null }
interface OrderRow {
  id: string; user_id: string; restaurant_id: string; restaurant_name: string; total: number; eta_minutes: number;
  address: string; status: string; placed_at: Date; next_at: Date | null;
}

export class Orders {
  /** Emits "status" with { orderId, userId, status } and "group" with { code, hostId } after each committed change. */
  readonly events = new EventEmitter().setMaxListeners(0);
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  // ---- Cart ----

  viewCart = (user: User) => this.db.tx((q) => this.describeCart(q, user));

  async addToCart(user: User, dishId: string, quantity: number, options: CartLimits & { replace_cart?: boolean } = {}) {
    return this.db.tx(async (q) => {
      const cart = await this.lockCart(q, user);
      const [dish] = await q<Dish>('SELECT * FROM dishes WHERE id = $1', [dishId.trim().toUpperCase()]);
      if (!dish) throw new DomainError('DISH_NOT_FOUND', `No dish has id ${dishId}. Use an id from search_restaurants or get_menu.`, {}, 404);
      const restaurant = await this.restaurant(q, dish.restaurant_id);

      await this.tighten(q, user, cart, options);
      const [conflict] = conflictsFor(dish, await limitsFor(q, user));
      if (conflict) {
        throw new DomainError(conflict.code, `${dish.name} was not added: it ${conflict.message}. This cannot be overridden; suggest a different dish.`, { dish_id: dish.id, allergens: dish.allergens });
      }
      this.assertCanServe(restaurant, user);

      if (cart.restaurant_id && cart.restaurant_id !== restaurant.id) {
        if (await openGroup(q, user.id)) {
          throw new DomainError('GROUP_ORDER_OPEN', 'Friends are adding dishes from the current restaurant. Order from the same one, or the user can close the group order in the Twiggy app first.');
        }
        if (!options.replace_cart) {
          throw new DomainError('DIFFERENT_RESTAURANT', 'The cart holds dishes from another restaurant and an order comes from one restaurant. Ask the user, then retry with replace_cart=true to start over.', { cart_restaurant_id: cart.restaurant_id });
        }
        await q('DELETE FROM cart_items WHERE user_id = $1', [user.id]);
      }
      await q('UPDATE carts SET restaurant_id = $2 WHERE user_id = $1', [user.id, restaurant.id]);
      const [existing] = await q<{ quantity: number }>('SELECT quantity FROM cart_items WHERE user_id = $1 AND dish_id = $2', [user.id, dish.id]);
      await this.setQuantity(q, user, dish.id, (existing?.quantity ?? 0) + quantity);
      return this.describeCart(q, user);
    });
  }

  /** Sets the exact quantity of a dish already in the cart; 0 removes it. */
  async updateCartItem(user: User, dishId: string, quantity: number) {
    return this.db.tx(async (q) => {
      await this.lockCart(q, user);
      const id = dishId.trim().toUpperCase();
      const [existing] = await q('SELECT 1 FROM cart_items WHERE user_id = $1 AND dish_id = $2', [user.id, id]);
      if (!existing) throw new DomainError('NOT_IN_CART', `${dishId} is not in the cart.`, {}, 404);
      if (quantity > 0) {
        await this.setQuantity(q, user, id, quantity);
      } else {
        await q('DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2', [user.id, id]);
        const [left] = await q('SELECT 1 FROM cart_items WHERE user_id = $1 LIMIT 1', [user.id]);
        // Order limits survive an emptied cart so that removing and re-adding cannot shed an allergy.
        if (!left && !(await openGroup(q, user.id))) await q('UPDATE carts SET restaurant_id = NULL WHERE user_id = $1', [user.id]);
      }
      return this.describeCart(q, user);
    });
  }

  /** Forgets the cart and the limits stated for that order. Only the user can do this, through the web app. */
  async resetCart(user: User) {
    const [group] = await this.db.tx(async (q) => {
      await q('DELETE FROM carts WHERE user_id = $1', [user.id]);
      return q<{ code: string }>(`UPDATE group_orders SET status = 'closed' WHERE host_id = $1 AND status = 'open' RETURNING code`, [user.id]);
    });
    if (group) this.events.emit('group', { code: group.code, hostId: user.id });
  }

  // ---- Checkout ----

  async preview(user: User, limits: CartLimits & { max_total?: number; max_eta_minutes?: number } = {}) {
    return this.db.tx(async (q) => {
      const row = await this.lockCart(q, user);
      await this.tighten(q, user, row, limits);
      const cart = await this.checkedCart(q, user);
      if (limits.max_total !== undefined && cart.total > limits.max_total) {
        throw new DomainError('OVER_MAX_TOTAL', `The cart is ₹${cart.total}, above the ₹${limits.max_total} the user asked for. Change the cart or ask the user for a new limit.`, { total: cart.total });
      }
      if (limits.max_eta_minutes !== undefined && cart.eta_minutes! > limits.max_eta_minutes) {
        throw new DomainError('TOO_SLOW', `Delivery takes about ${cart.eta_minutes} minutes, above the ${limits.max_eta_minutes} the user asked for.`, { eta_minutes: cart.eta_minutes });
      }
      const reasons = this.extraConfirmationReasons(user, cart.total);
      const confirmation = await this.issueConfirmation(q, user, cart, 1);
      return {
        ...confirmation,
        cart,
        delivery_address: user.address,
        payment: 'Cash on delivery',
        requires_second_confirmation: reasons.length > 0,
        second_confirmation_reasons: reasons,
        next_step: 'Show this preview and wait for the user to say yes. Only then call place_order with this confirmation_id.',
      };
    });
  }

  async place(user: User, confirmationId: string) {
    const outcome = await this.db.tx(async (q) => {
      await this.lockCart(q, user);
      const [c] = await q<{ id: string; cart_hash: string; total: number; stage: number; used_at: Date | null; expired: boolean }>(
        `SELECT id, cart_hash, total, stage, used_at, expires_at <= now() AS expired FROM confirmations WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [confirmationId, user.id]);
      if (!c) throw new DomainError('INVALID_CONFIRMATION', 'This confirmation id is not valid. Call preview_order and show the user the result.');
      if (c.used_at) {
        const [order] = await q<{ id: string }>('SELECT id FROM orders WHERE confirmation_id = $1', [c.id]);
        throw new DomainError('CONFIRMATION_USED', order ? `This confirmation already placed order ${order.id}. Nothing was ordered again.` : 'This confirmation was replaced by a newer one. Call preview_order again.', order ? { order_id: order.id } : {});
      }
      if (c.expired) throw new DomainError('CONFIRMATION_EXPIRED', 'This confirmation has expired. Call preview_order again.');

      // Everything is checked again here: the profile, menu or opening status may have changed since the preview.
      const cart = await this.checkedCart(q, user);
      if (this.cartHash(user, cart) !== c.cart_hash) {
        throw new DomainError('CART_CHANGED', 'The cart, price or address changed after the preview. Call preview_order again and show the new total.');
      }
      await q('UPDATE confirmations SET used_at = now() WHERE id = $1', [c.id]);

      const reasons = this.extraConfirmationReasons(user, cart.total);
      if (reasons.length && c.stage === 1) {
        // Returned, not thrown, so that the transaction commits the second-stage confirmation.
        return { again: await this.issueConfirmation(q, user, cart, 2), reasons, total: cart.total };
      }

      const id = `TWG-${randomBytes(5).toString('hex').toUpperCase()}`;
      await q(
        `INSERT INTO orders (id, user_id, restaurant_id, confirmation_id, total, eta_minutes, address, status, next_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'PLACED', now() + make_interval(secs => $8))`,
        [id, user.id, cart.restaurant!.restaurant_id, c.id, cart.total, cart.eta_minutes, user.address, LIFECYCLE[0].seconds / config.simSpeed]);
      await q(
        `INSERT INTO order_items SELECT $2, d.id, d.name, d.price, sum(i.quantity)::int FROM (${LINES}) i JOIN dishes d ON d.id = i.dish_id GROUP BY d.id`,
        [user.id, id]);
      await q(`UPDATE group_orders SET status = 'ordered', order_id = $2 WHERE host_id = $1 AND status = 'open' AND expires_at > now()`, [user.id, id]);
      await q(`INSERT INTO order_events VALUES ($1, 'PLACED', now())`, [id]);
      await q('DELETE FROM carts WHERE user_id = $1', [user.id]);
      return { orderId: id };
    });

    if ('again' in outcome) {
      throw new DomainError(
        'SECOND_CONFIRMATION_REQUIRED',
        `Nothing has been ordered yet. ${outcome.reasons!.join(' ')} Ask the user again, stating the ₹${outcome.total} total. If they say yes again, call place_order with the new confirmation_id.`,
        { ...outcome.again, total: outcome.total, reasons: outcome.reasons });
    }
    this.events.emit('status', { orderId: outcome.orderId, userId: user.id, status: 'PLACED' });
    return this.track(user, outcome.orderId!);
  }

  // ---- Orders ----

  /** Without an id, returns the most recent order. */
  async track(user: User, orderId?: string) {
    const [order] = await this.db.query<OrderRow>(
      `SELECT o.*, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.user_id = $1 AND ($2::text IS NULL OR o.id = $2) ORDER BY o.placed_at DESC LIMIT 1`,
      [user.id, orderId?.trim().toUpperCase() ?? null]);
    if (!order) throw new DomainError('ORDER_NOT_FOUND', orderId ? `You have no order ${orderId}.` : 'You have no orders yet.', {}, 404);
    const items = await this.db.query<{ dish_id: string; name: string; price: number; quantity: number }>(
      'SELECT dish_id, name, price, quantity FROM order_items WHERE order_id = $1 ORDER BY dish_id', [order.id]);
    const history = await this.db.query<{ status: string; at: Date }>('SELECT status, at FROM order_events WHERE order_id = $1 ORDER BY at', [order.id]);
    return {
      order_id: order.id, status: order.status, restaurant: { restaurant_id: order.restaurant_id, name: order.restaurant_name },
      items, total: order.total, eta_minutes: order.eta_minutes, delivery_address: order.address, placed_at: order.placed_at.toISOString(),
      can_cancel: CANCELLABLE.includes(order.status), history: history.map((h) => ({ status: h.status, at: h.at.toISOString() })),
    };
  }

  /** The latest orders, newest first. */
  async history(user: User) {
    const rows = await this.db.query<{ id: string }>('SELECT id FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 20', [user.id]);
    return { orders: await Promise.all(rows.map((r) => this.track(user, r.id))) };
  }

  async cancel(user: User, orderId: string) {
    const id = orderId.trim().toUpperCase();
    const [cancelled] = await this.db.query(
      `WITH changed AS (UPDATE orders SET status = 'CANCELLED', next_at = NULL WHERE id = $1 AND user_id = $2 AND status = ANY($3) RETURNING id)
       INSERT INTO order_events SELECT id, 'CANCELLED', now() FROM changed RETURNING order_id`, [id, user.id, CANCELLABLE]);
    const order = await this.track(user, id);
    if (!cancelled) {
      throw new DomainError('CANNOT_CANCEL', `Order ${id} is ${order.status} and can no longer be cancelled.`, { status: order.status }, 409);
    }
    this.events.emit('status', { orderId: id, userId: user.id, status: 'CANCELLED' });
    return order;
  }

  /** Dishes this user orders most, for "the usual". Only what is safe and available now. */
  async usual(user: User) {
    const limits = await limitsFor(this.db.query, user);
    const rows = await this.db.query<Dish & { restaurant_name: string; times: number; quantity: number }>(
      `SELECT d.*, r.name AS restaurant_name, count(*)::int AS times, round(avg(i.quantity))::int AS quantity
       FROM order_items i JOIN orders o ON o.id = i.order_id JOIN dishes d ON d.id = i.dish_id JOIN restaurants r ON r.id = d.restaurant_id
       WHERE o.user_id = $1 AND o.status <> 'CANCELLED' AND r.is_open AND r.city = $2
       GROUP BY d.id, r.name ORDER BY times DESC, max(o.placed_at) DESC LIMIT 10`, [user.id, user.city]);
    return rows.filter((d) => !conflictsFor(d, limits).length).slice(0, 3).map((d) => ({
      dish_id: d.id, name: d.name, price: d.price, restaurant_id: d.restaurant_id, restaurant_name: d.restaurant_name,
      times_ordered: d.times, usual_quantity: d.quantity,
    }));
  }

  /** Moves every due order one step on. The status check makes concurrent runs harmless. */
  async tick(): Promise<void> {
    for (const { status, next } of LIFECYCLE) {
      const following = LIFECYCLE.find((s) => s.status === next);
      const moved = await this.db.query<{ id: string; user_id: string }>(
        `WITH changed AS (
           UPDATE orders SET status = $2, next_at = CASE WHEN $3::float8 IS NULL THEN NULL ELSE now() + make_interval(secs => $3::float8) END
           WHERE status = $1 AND next_at <= now() RETURNING id, user_id
         ), logged AS (INSERT INTO order_events SELECT id, $2, now() FROM changed)
         SELECT id, user_id FROM changed`,
        [status, next, following ? following.seconds / config.simSpeed : null]);
      for (const order of moved) this.events.emit('status', { orderId: order.id, userId: order.user_id, status: next });
    }
  }

  startSimulator(): () => void {
    let running = false;
    const timer = setInterval(async () => {
      if (running) return;
      running = true;
      await this.tick().catch((error) => console.error('Order simulator tick failed:', error));
      running = false;
    }, 1000);
    return () => clearInterval(timer);
  }

  // ---- Internals ----

  /** Creates the cart if needed and locks it, so changes and checkout for one user happen one at a time. */
  private async lockCart(q: Query, user: User): Promise<CartRow> {
    await q('INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user.id]);
    const [cart] = await q<CartRow>('SELECT restaurant_id, avoid_allergens, diet FROM carts WHERE user_id = $1 FOR UPDATE', [user.id]);
    return cart!;
  }

  private async tighten(q: Query, user: User, cart: CartRow, limits: CartLimits) {
    if (!limits.diet && !limits.avoid_allergens?.length) return;
    const strictness: Diet[] = ['nonveg', 'eggetarian', 'veg', 'jain'];
    const diet = [cart.diet, limits.diet].filter((d): d is Diet => !!d).sort((a, b) => strictness.indexOf(b) - strictness.indexOf(a))[0] ?? null;
    const allergens = normaliseAllergens([...cart.avoid_allergens, ...(limits.avoid_allergens ?? [])]);
    await q('UPDATE carts SET diet = $2, avoid_allergens = $3 WHERE user_id = $1', [user.id, diet, allergens]);
  }

  private async restaurant(q: Query, id: string): Promise<Restaurant> {
    return (await q<Restaurant>('SELECT * FROM restaurants WHERE id = $1', [id]))[0]!;
  }

  private assertCanServe(restaurant: Restaurant, user: User) {
    if (!restaurant.is_open) throw new DomainError('RESTAURANT_CLOSED', `${restaurant.name} is closed and cannot take orders. Suggest another restaurant.`);
    if (restaurant.city !== user.city) {
      throw new DomainError('OUT_OF_DELIVERY_AREA', `${restaurant.name} is in ${restaurant.city} and cannot deliver to ${user.city}.`);
    }
  }

  private async setQuantity(q: Query, user: User, dishId: string, quantity: number) {
    if (quantity > MAX_QUANTITY) throw new DomainError('QUANTITY_LIMIT', `At most ${MAX_QUANTITY} of one dish can be ordered.`, { max: MAX_QUANTITY });
    await q(
      `INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1, $2, $3) ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = $3`,
      [user.id, dishId, quantity]);
  }

  private lines = (q: Query, user: User) =>
    q<Line>(`SELECT d.*, i.quantity, i.person, i.person_diet, i.person_allergens FROM (${LINES}) i JOIN dishes d ON d.id = i.dish_id ORDER BY i.person NULLS FIRST, d.id`, [user.id]);

  private async describeCart(q: Query, user: User) {
    const [cart] = await q<CartRow>('SELECT restaurant_id, avoid_allergens, diet FROM carts WHERE user_id = $1', [user.id]);
    const lines = await this.lines(q, user);
    const restaurant = cart?.restaurant_id ? await this.restaurant(q, cart.restaurant_id) : null;
    return {
      restaurant: restaurant && { restaurant_id: restaurant.id, name: restaurant.name },
      items: lines.map((l) => ({
        dish_id: l.id, name: l.name, quantity: l.quantity, unit_price: l.price, line_total: l.price * l.quantity,
        veg_type: l.veg_type, spice_level: l.spice_level, allergens: l.allergens, ...(l.person ? { for_person: l.person } : {}),
      })),
      total: lines.reduce((sum, l) => sum + l.price * l.quantity, 0),
      eta_minutes: restaurant && lines.length ? Math.max(...lines.map((l) => l.prep_minutes)) + travelMinutes(restaurant, user) : null,
      order_limits: { diet: cart?.diet ?? null, avoid_allergens: cart?.avoid_allergens ?? [] },
    };
  }

  /** The cart, only if it can be ordered right now. */
  private async checkedCart(q: Query, user: User) {
    const cart = await this.describeCart(q, user);
    if (!cart.restaurant || !cart.items.length) throw new DomainError('EMPTY_CART', 'The cart is empty. Add a dish first.');
    this.assertCanServe(await this.restaurant(q, cart.restaurant.restaurant_id), user);
    const limits = await limitsFor(q, user);
    for (const line of await this.lines(q, user)) {
      // Everyone is held to their own limits: a friend may eat what the host may not, and the other way round.
      const [conflict] = conflictsFor(line, line.person ? { diets: [line.person_diet!], allergens: line.person_allergens! } : limits);
      if (conflict) throw new DomainError(conflict.code, `${line.name}${line.person ? ` for ${line.person}` : ''} ${conflict.message}. Remove it before ordering.`, { dish_id: line.id });
    }
    return cart;
  }

  private extraConfirmationReasons(user: User, total: number): string[] {
    const reasons: string[] = [];
    if (total > HIGH_VALUE_LIMIT) reasons.push(`${rupees(total)} is above ${rupees(HIGH_VALUE_LIMIT)}.`);
    if (user.budget !== null && total > user.budget) reasons.push(`${rupees(total)} is above the usual budget of ${rupees(user.budget)}.`);
    return reasons;
  }

  private cartHash(user: User, cart: { items: { dish_id: string; quantity: number; unit_price: number; for_person?: string }[] }) {
    const facts = [user.address, user.lat, user.lng, cart.items.map((i) => [i.dish_id, i.quantity, i.unit_price, i.for_person])];
    return createHash('sha256').update(JSON.stringify(facts)).digest('hex');
  }

  private async issueConfirmation(q: Query, user: User, cart: { items: { dish_id: string; quantity: number; unit_price: number; for_person?: string }[]; total: number }, stage: 1 | 2) {
    // One live confirmation per user: what they last saw is the only thing they can order.
    await q('UPDATE confirmations SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [user.id]);
    const id = `cnf_${randomBytes(18).toString('base64url')}`;
    const [row] = await q<{ expires_at: Date }>(
      `INSERT INTO confirmations (id, user_id, cart_hash, total, stage, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6)) RETURNING expires_at`,
      [id, user.id, this.cartHash(user, cart), cart.total, stage, config.confirmationTtlSeconds]);
    return { confirmation_id: id, expires_at: row!.expires_at.toISOString() };
  }
}
