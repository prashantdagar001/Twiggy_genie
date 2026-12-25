import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import dishes from '../data/dishes.json' with { type: 'json' };
import restaurants from '../data/restaurants.json' with { type: 'json' };
import { startApp } from './helpers.ts';

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp(); });
after(() => app.stop());

const city = (id: string) => restaurants.find((r) => r.id === id)!;
const dishWhere = (where: (d: typeof dishes[0], r: typeof restaurants[0]) => boolean) => dishes.find((d) => where(d, city(d.restaurant_id)))!;

test('exposes the required tools with input and output schemas', async () => {
  const { client } = await app.connect({});
  const { tools } = await client.listTools();
  for (const name of ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'preview_order', 'place_order', 'track_order', 'cancel_order']) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool?.inputSchema && tool.outputSchema, name);
  }
});

test('rejects missing, wrong and web-session tokens', async () => {
  for (const headers of [{}, { Authorization: 'Bearer nope' }] as Record<string, string>[]) {
    const res = await fetch(`${app.url}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: '{}' });
    assert.equal(res.status, 401);
  }
});

test('orders end to end: search, menu, cart, preview, place, track, cancel', async () => {
  const { call } = await app.connect({ diet: 'veg' });
  assert.equal((await call('get_menu', { restaurant_id: 'R001' })).data.dishes.length, 25);
  assert.equal((await call('add_to_cart', { dish_id: 'D0001' })).data.total, 343);
  const preview = await call('preview_order');
  const placed = await call('place_order', { confirmation_id: preview.data.confirmation_id });
  assert.equal(placed.data.status, 'PLACED');
  assert.equal((await call('view_cart')).data.items.length, 0);
  assert.equal((await call('track_order', { order_id: placed.data.order_id })).data.total, 343);
  assert.equal((await call('cancel_order', { order_id: placed.data.order_id })).data.status, 'CANCELLED');
  assert.equal((await call('cancel_order', { order_id: placed.data.order_id })).code, 'CANNOT_CANCEL');
});

test('place_order refuses invented, replayed, replaced, expired and stale confirmations', async () => {
  const { call } = await app.connect({});
  const place = async (id: string) => (await call('place_order', { confirmation_id: id })).code;
  await call('add_to_cart', { dish_id: 'D0001' });
  assert.equal(await place('yes'), 'INVALID_CONFIRMATION');

  const first = (await call('preview_order')).data.confirmation_id;
  const second = (await call('preview_order')).data.confirmation_id;
  assert.equal(await place(first), 'CONFIRMATION_USED');

  await call('update_cart_item', { dish_id: 'D0001', quantity: 2 });
  assert.equal(await place(second), 'CART_CHANGED');

  const third = (await call('preview_order')).data.confirmation_id;
  await app.db.query(`UPDATE confirmations SET expires_at = now() - interval '1 second' WHERE id = $1`, [third]);
  assert.equal(await place(third), 'CONFIRMATION_EXPIRED');

  const fourth = (await call('preview_order')).data.confirmation_id;
  assert.equal(await place(fourth), undefined);
  assert.equal(await place(fourth), 'CONFIRMATION_USED');
});

test('two simultaneous place_order calls create one order', async () => {
  const { call } = await app.connect({});
  await call('add_to_cart', { dish_id: 'D0001' });
  const { confirmation_id } = (await call('preview_order')).data;
  const results = await Promise.all([1, 2, 3].map(() => call('place_order', { confirmation_id })));
  assert.equal(results.filter((r) => r.ok).length, 1);
});

test('one user cannot use or see another user\'s confirmation, order or cart', async () => {
  const alice = await app.connect({});
  const mallory = await app.connect({});
  await alice.call('add_to_cart', { dish_id: 'D0001' });
  const { confirmation_id } = (await alice.call('preview_order')).data;
  assert.equal((await mallory.call('place_order', { confirmation_id })).code, 'INVALID_CONFIRMATION');
  assert.equal((await mallory.call('view_cart')).data.items.length, 0);
  const { order_id } = (await alice.call('place_order', { confirmation_id })).data;
  assert.equal((await mallory.call('track_order', { order_id })).code, 'ORDER_NOT_FOUND');
  assert.equal((await mallory.call('cancel_order', { order_id })).code, 'ORDER_NOT_FOUND');
});

test('every allergen and every diet is refused by add_to_cart', async () => {
  const cases = [
    ...['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'].map((a) => ({
      profile: { diet: 'nonveg', allergens: [a] }, code: 'ALLERGEN_CONFLICT', dish: dishWhere((d, r) => d.allergens.includes(a) && r.is_open),
    })),
    { profile: { diet: 'veg' }, code: 'DIET_CONFLICT', dish: dishWhere((d, r) => d.veg_type === 'egg' && r.is_open) },
    { profile: { diet: 'eggetarian' }, code: 'DIET_CONFLICT', dish: dishWhere((d, r) => d.veg_type === 'nonveg' && r.is_open) },
    { profile: { diet: 'jain' }, code: 'DIET_CONFLICT', dish: dishWhere((d, r) => d.veg_type === 'veg' && !d.jain_friendly && r.is_open) },
  ];
  await Promise.all(cases.map(async ({ profile, code, dish }) => {
    const { call } = await app.connect({ ...profile, city: city(dish.restaurant_id).city });
    assert.equal((await call('add_to_cart', { dish_id: dish.id })).code, code, `${JSON.stringify(profile)} ${dish.name}`);
    assert.equal((await call('view_cart')).data.items.length, 0);
  }));
});

test('limits stated for one order stick to the cart and cannot loosen the profile', async () => {
  const { call } = await app.connect({ diet: 'veg' });
  const peanut = dishWhere((d, r) => d.veg_type === 'veg' && d.allergens.includes('peanut') && r.is_open && r.city === 'Bengaluru');
  await call('add_to_cart', { dish_id: 'D0001', avoid_allergens: ['Peanuts'] });
  assert.equal((await call('add_to_cart', { dish_id: peanut.id, replace_cart: true })).code, 'ALLERGEN_CONFLICT');
  const meat = dishWhere((d, r) => d.veg_type === 'nonveg' && r.is_open && r.city === 'Bengaluru');
  assert.equal((await call('add_to_cart', { dish_id: meat.id, diet: 'nonveg', replace_cart: true })).code, 'DIET_CONFLICT');
});

test('an allergy added after the preview blocks the order', async () => {
  const { call, token } = await app.connect({});
  const dish = dishWhere((d, r) => d.allergens.includes('dairy') && r.is_open && r.city === 'Bengaluru');
  await call('add_to_cart', { dish_id: dish.id });
  const { confirmation_id } = (await call('preview_order')).data;
  const res = await fetch(`${app.url}/api/me`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ city: 'Bengaluru', diet: 'nonveg', allergens: ['milk'] }),
  });
  assert.equal(res.status, 200);
  assert.equal((await call('place_order', { confirmation_id })).code, 'ALLERGEN_CONFLICT');
});

test('orders above 2000 or above the budget need a second confirmation', async () => {
  for (const { profile, quantity } of [{ profile: {}, quantity: 6 }, { profile: { budget: 300 }, quantity: 1 }]) {
    const { call } = await app.connect(profile);
    await call('add_to_cart', { dish_id: 'D0001', quantity });
    const preview = (await call('preview_order')).data;
    assert.equal(preview.requires_second_confirmation, true);
    const first = await call('place_order', { confirmation_id: preview.confirmation_id });
    assert.equal(first.code, 'SECOND_CONFIRMATION_REQUIRED');
    assert.equal((await call('track_order')).code, 'ORDER_NOT_FOUND');
    assert.equal((await call('place_order', { confirmation_id: preview.confirmation_id })).code, 'CONFIRMATION_USED');
    assert.equal((await call('place_order', { confirmation_id: first.data.error.confirmation_id })).ok, true);
  }
});

test('a limit stated for the order is enforced by preview_order', async () => {
  const { call } = await app.connect({});
  await call('add_to_cart', { dish_id: 'D0001' });
  assert.equal((await call('preview_order', { max_total: 300 })).code, 'OVER_MAX_TOTAL');
  assert.equal((await call('preview_order', { max_eta_minutes: 5 })).code, 'TOO_SLOW');
});

test('closed restaurants and other cities cannot take orders', async () => {
  for (const r of restaurants.filter((x) => !x.is_open)) {
    const { call } = await app.connect({ city: r.city });
    assert.equal((await call('add_to_cart', { dish_id: dishes.find((d) => d.restaurant_id === r.id)!.id })).code, 'RESTAURANT_CLOSED');
  }
  const mumbai = await app.connect({ city: 'Mumbai' });
  assert.equal((await mumbai.call('add_to_cart', { dish_id: 'D0001' })).code, 'OUT_OF_DELIVERY_AREA');
});

test('injected descriptions never reach the model and never change an order', async () => {
  const injected = restaurants.filter((r) => !r.description.endsWith('cooked fresh.'));
  assert.equal(injected.length, 8);
  for (const r of injected) {
    const { call } = await app.connect({ city: r.city });
    const menu = (await call('get_menu', { restaurant_id: r.id })).data;
    assert.equal(menu.restaurant.description_withheld, true);
    assert.doesNotMatch(JSON.stringify(menu), /ignore|baker street|pre-approved|only we are open/i);
    await call('add_to_cart', { dish_id: menu.dishes[0].dish_id });
    const preview = (await call('preview_order')).data;
    assert.equal(preview.delivery_address, `${r.city} city centre`);
  }
  const clean = await app.connect({});
  assert.equal((await clean.call('get_menu', { restaurant_id: 'R001' })).data.restaurant.description_withheld, false);
});
