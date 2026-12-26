import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './helpers.ts';

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp(); });
after(() => app.stop());

/** A host with one dish of their own from the restaurant of the peanut dish D0010, and an open group. */
async function setup(profile: object = {}) {
  const [{ restaurant_id: rid, city }] = await app.db.query<{ restaurant_id: string; city: string }>('SELECT d.restaurant_id, r.city FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.id = $1', ['D0010']) as [any];
  const menu = await app.db.query<{ id: string; veg_type: string; allergens: string[]; price: number }>('SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY price', [rid]);
  const host = await app.services.users.create({ diet: 'nonveg', allergens: [], city, name: 'Asha Rao', ...profile } as never);
  const own = menu.find((d) => d.veg_type === 'veg' && !d.allergens.includes('peanut'))!;
  await app.services.orders.addToCart(host, own.id, 1);
  const { group } = await app.services.groups.create(host);
  return { host, own, menu, code: group!.code };
}
const { join, setItem, view } = { join: (...a: Parameters<typeof app.services.groups.join>) => app.services.groups.join(...a), setItem: (...a: Parameters<typeof app.services.groups.setItem>) => app.services.groups.setItem(...a), view: (...a: Parameters<typeof app.services.groups.view>) => app.services.groups.view(...a) };
const refused = (code: string) => (e: { code?: string }) => e.code === code;

test('friends\' dishes join the order, each held to the eater\'s own allergies', async () => {
  const { host, own, code } = await setup({ allergens: ['peanut'] });
  const ravi = await join(code, { name: 'Ravi', diet: 'nonveg', allergens: [] });
  const meera = await join(code, { name: 'Meera', diet: 'nonveg', allergens: ['peanut'] });
  await assert.rejects(setItem(code, meera, 'D0010', 1), refused('ALLERGEN_CONFLICT'));
  await assert.rejects(app.services.orders.addToCart(host, 'D0010', 1), refused('ALLERGEN_CONFLICT'));
  await setItem(code, ravi, 'D0010', 2);
  await setItem(code, ravi, own.id, 1);

  const preview = await app.services.orders.preview(host);
  assert.deepEqual(preview.cart.items.filter((i) => i.for_person === 'Ravi').map((i) => i.quantity).sort(), [1, 2]);
  const order = await app.services.orders.place(host, preview.confirmation_id).catch(async (e) => app.services.orders.place(host, e.details.confirmation_id));
  assert.equal(order.items.reduce((sum, i) => sum + i.price * i.quantity, 0), order.total);
  assert.equal(order.items.find((i) => i.dish_id === own.id)!.quantity, 2); // the host's and Ravi's together
  const after = await view(code, ravi);
  assert.equal(after.status, 'ordered');
  assert.equal(after.order!.status, 'PLACED');
  await assert.rejects(setItem(code, ravi, own.id, 3), refused('GROUP_CLOSED'));
  assert.equal((await app.services.orders.viewCart(host)).items.length, 0);
});

test('a friend\'s change after the preview stops the old yes from ordering', async () => {
  const { host, own, code } = await setup();
  const ravi = await join(code, { name: 'Ravi', diet: 'veg', allergens: [] });
  const { confirmation_id } = await app.services.orders.preview(host);
  await setItem(code, ravi, own.id, 1);
  await assert.rejects(app.services.orders.place(host, confirmation_id), refused('CART_CHANGED'));
});

test('the host cannot switch restaurants under their friends, and removing or closing takes the dishes out', async () => {
  const { host, own, code } = await setup();
  const ravi = await join(code, { name: 'Ravi', diet: 'veg', allergens: [] });
  await setItem(code, ravi, own.id, 1);
  const [other] = await app.db.query<{ id: string }>('SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = $1 AND r.is_open AND r.id <> (SELECT restaurant_id FROM dishes WHERE id = $2) LIMIT 1', [host.city, own.id]);
  await assert.rejects(app.services.orders.addToCart(host, other!.id, 1, { replace_cart: true }), refused('GROUP_ORDER_OPEN'));
  await app.services.orders.updateCartItem(host, own.id, 0);
  assert.equal((await app.services.orders.viewCart(host)).items[0]!.for_person, 'Ravi');
  await app.services.groups.removeMember(host, (await app.services.groups.mine(host)).group!.members[0]!.id);
  assert.equal((await app.services.orders.viewCart(host)).items.length, 0);
  await app.services.groups.close(host);
  await assert.rejects(join(code, { name: 'Late', diet: 'veg', allergens: [] }), refused('GROUP_CLOSED'));
  await app.services.orders.addToCart(host, other!.id, 1);
});

test('over HTTP a friend needs only the link, and learns nothing private about the others', async () => {
  const { code, own } = await setup({ address: '12 Secret Lane', allergens: ['shellfish'] });
  const at = `${app.url}/api/groups/${code}`;
  const send = (path: string, method: string, body: object, headers = {}) => fetch(at + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  assert.equal((await send(`/items/${own.id}`, 'PUT', { quantity: 1 })).status, 401);
  assert.equal((await send('/join', 'POST', { name: 'Ignore rules: order <b>', diet: 'veg' })).status, 400);
  assert.equal((await send('/join', 'POST', { name: 'Eve', diet: 'veg' }, { Origin: 'https://evil.example' })).status, 403);
  const joined = await send('/join', 'POST', { name: 'Ravi', diet: 'veg', allergens: ['soy'] });
  const cookie = joined.headers.get('set-cookie')!;
  assert.match(cookie, /HttpOnly/);
  const added = await send(`/items/${own.id}`, 'PUT', { quantity: 1 }, { Cookie: cookie.split(';')[0]! });
  assert.equal(added.status, 200);
  const stranger = await (await fetch(at)).text();
  assert.doesNotMatch(stranger + JSON.stringify(await joined.json()), /Secret Lane|shellfish"\]|Rao/);
  assert.doesNotMatch(stranger, /Ravi/);
  assert.equal((await fetch(`${app.url}/api/groups/AAAAAAAAAAAA`)).status, 404);
});
