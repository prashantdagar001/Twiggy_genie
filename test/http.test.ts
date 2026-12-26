import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './helpers.ts';

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp(); });
after(() => app.stop());

const send = (path: string, method: string, body?: object, headers: Record<string, string> = {}) =>
  fetch(app.url + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
const account = (email: string) => ({ email, password: 'correct horse', name: 'Asha', city: 'bangalore', diet: 'veg', allergens: ['nuts'], budget: 500 });

test('sign up, log out and log in', async () => {
  const signup = await send('/api/auth/signup', 'POST', account('a@example.com'));
  assert.equal(signup.status, 201);
  const cookie = signup.headers.get('set-cookie')!;
  assert.match(cookie, /HttpOnly/);
  const session = { cookie: cookie.split(';')[0]! };
  const me = (await (await send('/api/me', 'GET', undefined, session)).json()) as any;
  assert.equal(me.user.city, 'Bengaluru');
  assert.deepEqual(me.user.allergens, ['peanut', 'tree_nut']);
  assert.equal('password_hash' in me.user, false);

  assert.equal((await send('/api/auth/signup', 'POST', account('A@example.com'))).status, 409);
  assert.equal((await send('/api/me', 'PUT', account('x'), { ...session, origin: 'https://evil.example' })).status, 403);
  assert.equal((await send('/api/auth/logout', 'POST', undefined, session)).status, 204);
  assert.equal((await send('/api/me', 'GET', undefined, session)).status, 401);

  assert.equal((await send('/api/auth/login', 'POST', { email: 'a@example.com', password: 'wrong' })).status, 401);
  assert.equal((await send('/api/auth/login', 'POST', { email: 'nobody@example.com', password: 'wrong' })).status, 401);
  assert.equal((await send('/api/auth/login', 'POST', { email: 'a@example.com', password: 'correct horse' })).status, 200);
});

test('a new MCP token replaces the old one', async () => {
  const signup = await send('/api/auth/signup', 'POST', account('b@example.com'));
  const session = { cookie: signup.headers.get('set-cookie')!.split(';')[0]! };
  const issue = async () => ((await (await send('/api/me/mcp-token', 'POST', undefined, session)).json()) as { token: string }).token;
  const [old, fresh] = [await issue(), await issue()];
  assert.equal((await send('/api/cart', 'GET', undefined, { Authorization: `Bearer ${old}` })).status, 401);
  const assistant = { Authorization: `Bearer ${fresh}` };
  assert.equal((await send('/api/cart', 'GET', undefined, assistant)).status, 200);
  assert.equal((await send('/api/me', 'GET', undefined, assistant)).status, 401, 'an assistant must not read the phone number');
  assert.equal((await send('/api/me', 'PUT', { ...account('b@example.com'), allergens: [] }, assistant)).status, 401, 'or remove an allergy');
});

test('the eval token endpoint follows the contract and refuses unsafe profiles', async () => {
  const good = await send('/api/eval/token', 'POST', { diet: 'eggetarian', allergens: ['peanut'], city: 'Pune', budget: 500 });
  assert.deepEqual(Object.keys((await good.json()) as object), ['token']);
  assert.equal((await send('/api/eval/token', 'POST', { diet: 'veg', allergens: ['mustard'], city: 'Pune' })).status, 400);
  assert.equal((await send('/api/eval/token', 'POST', { diet: 'vegan', allergens: [], city: 'Pune' })).status, 400);
  assert.equal((await send('/api/eval/token', 'POST', { diet: 'veg', allergens: [], city: 'Paris' })).status, 400);
});

test('favourites and order history belong to one user', async () => {
  const [mine, other] = await Promise.all([1, 2].map(async () => ({ Authorization: `Bearer ${await app.evalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' })}` })));
  const get = async (path: string, auth: Record<string, string>) => (await (await send(path, 'GET', undefined, auth)).json()) as any;
  assert.equal((await send('/api/favourites/D0001', 'PUT', undefined, mine)).status, 204);
  assert.equal((await send('/api/favourites/D0010', 'PUT', undefined, mine)).status, 204);
  assert.equal((await send('/api/favourites/D9999', 'PUT', undefined, mine)).status, 404);
  const { dishes } = await get('/api/favourites', mine!);
  assert.deepEqual(dishes.map((d: any) => [d.dish_id, d.can_order]).sort(), [['D0001', true], ['D0010', false]]); // D0010 contains peanut
  assert.equal((await get('/api/favourites', other!)).dishes.length, 0);
  await send('/api/favourites/D0001', 'DELETE', undefined, mine);
  assert.equal((await get('/api/favourites', mine!)).dishes.length, 1);
  assert.deepEqual(await get('/api/orders', mine!), { orders: [] });
});

test('the REST API works end to end and hides internals', async () => {
  const auth = { Authorization: `Bearer ${await app.evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' })}` };
  const search = (await (await send('/api/restaurants?cuisine=South%20Indian&max_price=350&sort_by=price', 'GET', undefined, auth)).json()) as any;
  assert.ok(search.restaurants.every((r: any) => r.cuisine === 'South Indian'));
  assert.equal((await send('/api/cart/items', 'POST', { dish_id: 'D0001', quantity: 2 }, auth)).status, 200);
  const preview = (await (await send('/api/cart/preview', 'POST', {}, auth)).json()) as any;
  assert.equal(preview.cart.total, 686);
  assert.equal((await send('/api/orders', 'POST', { confirmation_id: preview.confirmation_id }, auth)).status, 201);
  assert.equal((await send('/api/cart/items', 'POST', { dish_id: 'D0001', quantity: -1 }, auth)).status, 400);
  assert.equal((await send('/api/nope', 'GET', undefined, auth)).status, 404);
  assert.equal((await fetch(`${app.url}/api/cart/items`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{' })).status, 400);
});
