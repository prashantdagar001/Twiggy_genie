import type { Db, Query } from '../db/db.ts';
import { DomainError } from './errors.ts';
import { distanceKm, travelMinutes } from './geo.ts';
import { romanise } from './hindi.ts';
import { conflictsFor, normaliseAllergens, type Diet, type Limits } from './safety.ts';
import { safeDescription } from './untrusted.ts';
import type { User } from './users.ts';

export interface Restaurant {
  id: string; name: string; city: string; cuisine: string; description: string; lat: number; lng: number;
  rating: number; open_hours: string; is_open: boolean; price_band: number;
}
export interface Dish {
  id: string; restaurant_id: string; name: string; veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
}

export interface SearchFilters {
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  diet?: Diet;
  avoid_allergens?: string[];
  min_price?: number;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  include_closed?: boolean;
  sort_by?: 'relevance' | 'price' | 'rating' | 'eta';
  limit?: number;
}

const FILLER = new Set(('a an the some something anything any me my i we for with and or of in from to food foods dish dishes meal please order get want ' +
  'under below nice good best tasty spicy mild vegetarian jain light lunch dinner breakfast snack free restaurant').split(' '));

const words = (query: string) =>
  romanise(query).toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w && !FILLER.has(w)).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w));

const matches = (haystack: string, word: string) =>
  /^\d+$/.test(word) ? haystack.split(/\W+/).includes(word) : haystack.includes(word);

/**
 * How many of the wanted words a dish satisfies. Restaurant names say nothing about the food ("Biryani Express" may be
 * Chinese), so they count only when the user names the restaurant; the other words must then match its dishes.
 */
function scoreMatch(wanted: string[], dish: Dish, restaurant: Restaurant): number {
  const food = `${dish.name} ${restaurant.cuisine}`.toLowerCase();
  const byFood = wanted.filter((w) => matches(food, w)).length;
  const place = words(restaurant.name).filter((w) => !/^\d+$/.test(w));
  if (!place.every((w) => wanted.includes(w))) return byFood;
  const number = /\d+$/.exec(restaurant.name)?.[0];
  const rest = wanted.filter((w) => !place.includes(w) && w !== number);
  return Math.max(byFood, wanted.length - rest.length + rest.filter((w) => matches(food, w)).length);
}

/** The user's profile combined with limits stated for the current order. Order limits can only add restrictions. */
export async function limitsFor(query: Query, user: User, extra: { diet?: Diet; avoid_allergens?: string[]; veg_only?: boolean } = {}): Promise<Limits> {
  // Read the profile again instead of trusting the caller's copy: it may have changed since they signed in.
  const [row] = await query<{ diet: Diet; allergens: Limits['allergens']; cart_diet: Diet | null; cart_allergens: string[] | null }>(
    `SELECT u.diet, u.allergens, c.diet AS cart_diet, c.avoid_allergens AS cart_allergens
     FROM users u LEFT JOIN carts c ON c.user_id = u.id WHERE u.id = $1`, [user.id]);
  const diets = [row!.diet, row!.cart_diet, extra.diet, extra.veg_only ? 'veg' as const : undefined].filter((d): d is Diet => !!d);
  return {
    diets: [...new Set(diets)],
    allergens: normaliseAllergens([...row!.allergens, ...(row!.cart_allergens ?? []), ...(extra.avoid_allergens ?? [])]),
  };
}

export class Catalogue {
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  async search(user: User, filters: SearchFilters) {
    const limits = await limitsFor(this.db.query, user, filters);
    const restaurants = new Map((await this.db.query<Restaurant>('SELECT * FROM restaurants WHERE city = $1', [user.city])).map((r) => [r.id, r]));
    const candidates = await this.db.query<Dish>(
      `SELECT d.* FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
       WHERE r.city = $1 AND ($2::text IS NULL OR r.cuisine ILIKE '%' || $2 || '%')
         AND d.price BETWEEN $3 AND $4 AND r.rating >= $5 AND d.spice_level BETWEEN $6 AND $7`,
      [user.city, filters.cuisine?.trim().replace(/s$/i, '') || null, filters.min_price ?? 0, filters.max_price ?? 1_000_000, filters.min_rating ?? 0,
        filters.min_spice ?? 0, filters.max_spice ?? 5]);

    const wanted = words(filters.query ?? '');
    let scored = candidates
      .map((dish) => {
        const r = restaurants.get(dish.restaurant_id)!;
        return { dish, restaurant: r, eta: dish.prep_minutes + travelMinutes(r, user), score: scoreMatch(wanted, dish, r) };
      })
      .filter((c) => c.eta <= (filters.max_eta_minutes ?? Infinity));
    const best = Math.max(0, ...scored.map((c) => c.score));
    const exact = best === wanted.length;
    scored = wanted.length ? scored.filter((c) => best > 0 && c.score === best) : scored;

    const hidden = { allergen: 0, diet: 0, restaurant_closed: 0 };
    const allowed = scored.filter(({ dish, restaurant }) => {
      const conflicts = conflictsFor(dish, limits);
      if (conflicts.some((c) => c.code === 'ALLERGEN_CONFLICT')) hidden.allergen++;
      else if (conflicts.length) hidden.diet++;
      else if (!restaurant.is_open && !filters.include_closed) hidden.restaurant_closed++;
      else return true;
      return false;
    });

    const order = {
      relevance: (a: typeof allowed[0], b: typeof allowed[0]) => b.dish.rating + b.restaurant.rating - a.dish.rating - a.restaurant.rating,
      rating: (a: typeof allowed[0], b: typeof allowed[0]) => b.dish.rating - a.dish.rating,
      price: (a: typeof allowed[0], b: typeof allowed[0]) => a.dish.price - b.dish.price,
      eta: (a: typeof allowed[0], b: typeof allowed[0]) => a.eta - b.eta,
    }[filters.sort_by ?? 'relevance'];
    const groups = new Map<string, typeof allowed>();
    for (const c of allowed.sort((a, b) => order(a, b) || a.dish.id.localeCompare(b.dish.id))) {
      groups.set(c.restaurant.id, [...(groups.get(c.restaurant.id) ?? []), c]);
    }

    let note = '';
    if (wanted.length && !exact && allowed.length) note = `Nothing matches "${filters.query}" exactly. These are the closest options; say so before suggesting one.`;
    if (!allowed.length) {
      note = hidden.allergen || hidden.diet
        ? 'Every match conflicts with the user\'s allergens or diet. Tell them why and offer something different.'
        : `Nothing in ${user.city} matches. Relax one filter or tell the user it is unavailable.`;
    }

    return {
      city: user.city,
      applied_limits: { diet: limits.diets, avoid_allergens: limits.allergens },
      exact_match: exact && allowed.length > 0,
      total_matching_dishes: allowed.length,
      hidden_dishes: hidden,
      note,
      restaurants: [...groups.values()].slice(0, filters.limit ?? 6).map((group) => ({
        ...publicRestaurant(group[0]!.restaurant, user),
        matching_dishes: group.slice(0, 4).map(({ dish, eta }) => ({
          dish_id: dish.id, name: dish.name, price: dish.price, veg_type: dish.veg_type, spice_level: dish.spice_level,
          allergens: dish.allergens, rating: dish.rating, eta_minutes: eta,
        })),
      })),
    };
  }

  /** Names of dishes this user may have from open restaurants in their city, without sizes such as "(Large)". */
  async dishNames(user: User, stated: { diet?: Diet; avoid_allergens?: string[] } = {}): Promise<string[]> {
    const limits = await limitsFor(this.db.query, user, stated);
    const dishes = await this.db.query<Dish>('SELECT d.* FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = $1 AND r.is_open', [user.city]);
    return [...new Set(dishes.filter((d) => !conflictsFor(d, limits).length).map((d) => d.name.replace(/\s*\(.*/, '')))].sort();
  }

  async menu(user: User, restaurantId: string) {
    const [restaurant] = await this.db.query<Restaurant>('SELECT * FROM restaurants WHERE id = $1', [restaurantId.trim().toUpperCase()]);
    if (!restaurant) throw new DomainError('RESTAURANT_NOT_FOUND', `No restaurant has id ${restaurantId}. Use an id from search_restaurants.`, {}, 404);
    const limits = await limitsFor(this.db.query, user);
    const dishes = await this.db.query<Dish>('SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY id', [restaurant.id]);
    return {
      restaurant: publicRestaurant(restaurant, user),
      dishes: dishes.map((dish) => {
        const blocked = blockedReasons(dish, restaurant, user, limits);
        return {
          dish_id: dish.id, name: dish.name, price: dish.price, veg_type: dish.veg_type, jain_friendly: dish.jain_friendly,
          spice_level: dish.spice_level, allergens: dish.allergens, rating: dish.rating, prep_minutes: dish.prep_minutes,
          can_order: blocked.length === 0, blocked_reasons: blocked,
        };
      }),
    };
  }

  async favourites(user: User) {
    const limits = await limitsFor(this.db.query, user);
    const dishes = await this.db.query<Dish>('SELECT d.* FROM favourites f JOIN dishes d ON d.id = f.dish_id WHERE f.user_id = $1 ORDER BY d.name, d.id', [user.id]);
    const restaurants = await this.db.query<Restaurant>('SELECT * FROM restaurants WHERE id = ANY($1)', [dishes.map((d) => d.restaurant_id)]);
    return {
      dishes: dishes.map((dish) => {
        const restaurant = restaurants.find((r) => r.id === dish.restaurant_id)!;
        const blocked = blockedReasons(dish, restaurant, user, limits);
        return {
          dish_id: dish.id, name: dish.name, price: dish.price, veg_type: dish.veg_type, spice_level: dish.spice_level, allergens: dish.allergens,
          rating: dish.rating, restaurant_id: restaurant.id, restaurant_name: restaurant.name, cuisine: restaurant.cuisine,
          can_order: blocked.length === 0, blocked_reasons: blocked,
        };
      }),
    };
  }

  async setFavourite(user: User, dishId: string, on: boolean) {
    if (!on) return void (await this.db.query('DELETE FROM favourites WHERE user_id = $1 AND dish_id = $2', [user.id, dishId]));
    const [dish] = await this.db.query('SELECT 1 FROM dishes WHERE id = $1', [dishId]);
    if (!dish) throw new DomainError('DISH_NOT_FOUND', `No dish has id ${dishId}.`, {}, 404);
    await this.db.query('INSERT INTO favourites VALUES ($1, $2) ON CONFLICT DO NOTHING', [user.id, dishId]);
  }
}

function blockedReasons(dish: Dish, restaurant: Restaurant, user: User, limits: Limits): string[] {
  const reasons: string[] = conflictsFor(dish, limits).map((c) => c.message);
  if (!restaurant.is_open) reasons.push('restaurant is closed');
  if (restaurant.city !== user.city) reasons.push(`restaurant does not deliver to ${user.city}`);
  return reasons;
}

function publicRestaurant(r: Restaurant, user: User) {
  return {
    restaurant_id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, ...safeDescription(r), rating: r.rating, is_open: r.is_open,
    open_hours: r.open_hours, price_band: r.price_band, distance_km: Math.round(distanceKm(r, user) * 10) / 10, travel_minutes: travelMinutes(r, user),
  };
}
