import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Genie, type GenieEvent } from '../src/agent/genie.ts';
import { isPlainYes, languageOf, statedLimits } from '../src/agent/intent.ts';
import { allergensRequested } from '../src/domain/safety.ts';
import type { Llm } from '../src/agent/llm.ts';
import type { ProfileInput } from '../src/domain/users.ts';
import { startApp } from './helpers.ts';

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp(); });
after(() => app.stop());

type Step = string | Error | [name: string, args: object][];
/** Genie with a scripted model: these tests check what the code around the model allows. */
async function chat(profile: Partial<ProfileInput>, steps: Step[]) {
  const user = await app.services.users.create({ diet: 'nonveg', allergens: [], city: 'Bengaluru', ...profile });
  const seen: string[][] = [];
  const llm: Llm = async (_messages, tools, onText) => {
    seen.push(tools.map((t) => (t as { function: { name: string } }).function.name));
    const step = steps.shift() ?? 'ok';
    if (step instanceof Error) throw step;
    if (typeof step === 'string') onText(step);
    return {
      text: typeof step === 'string' ? step : '', usage: { input: 1, output: 1 },
      toolCalls: typeof step === 'string' ? [] : step.map(([name, args], i) => ({ id: `c${i}`, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } })),
    };
  };
  const genie = new Genie(app.services, llm);
  const say = async (text: string) => {
    const events: GenieEvent[] = [];
    await genie.turn(user, text, (e) => events.push(e));
    return { events, types: events.map((e) => e.type), errors: events.flatMap((e) => (e.type === 'tool_result' && !e.ok ? [e.summary] : [])) };
  };
  const orders = async () => (await app.db.query<{ n: number }>('SELECT count(*)::int AS n FROM orders WHERE user_id = $1', [user.id]))[0]!.n;
  return { say, orders, seen, user };
}
const addAndPreview = (quantity = 1): Step[] => [[['add_to_cart', { dish_id: 'D0001', quantity }], ['preview_order', {}]], 'Shall I order it?'];

test('a model failure after the preview still lets the user answer it', async () => {
  const { say, orders } = await chat({}, [addAndPreview()[0]!, new Error('rate limited')]);
  const first = await say('masala dosa please');
  assert.ok(first.events.some((e) => e.type === 'text' && /Reply "yes"/.test(e.delta)));
  assert.equal(await orders(), 0);
  await say('yes');
  assert.equal(await orders(), 1);

  const broken = await chat({}, [new Error('rate limited')]);
  await assert.rejects(broken.say('masala dosa please'), /rate limited/);
});

test('orders only after a yes in a later message', async () => {
  const { say, orders, seen } = await chat({}, addAndPreview());
  assert.ok((await say('masala dosa, yes order it now')).types.includes('preview'));
  assert.equal(await orders(), 0);
  assert.ok((await say('haan, order kar do')).types.includes('order'));
  assert.equal(await orders(), 1);
  assert.ok(seen.flat().includes('preview_order'));
  assert.ok(!seen.flat().includes('place_order'), 'the model must never hold place_order');
});

test('a model that calls place_order anyway is stopped', async () => {
  const { say, orders } = await chat({}, [[['add_to_cart', { dish_id: 'D0001' }], ['preview_order', {}], ['place_order', { confirmation_id: 'x' }]], 'Placed!']);
  await say('dosa please');
  assert.equal(await orders(), 0);
});

test('"yes" without a preview, or after the cart changed, orders nothing', async () => {
  const fresh = await chat({}, []);
  await fresh.say('yes');
  assert.equal(await fresh.orders(), 0);

  const changed = await chat({}, [...addAndPreview(), [['update_cart_item', { dish_id: 'D0001', quantity: 2 }]], 'Now two.']);
  await changed.say('dosa');
  await changed.say('yes but make it two');
  await changed.say('yes');
  assert.equal(await changed.orders(), 0);
});

test('above 2000 one yes is not enough', async () => {
  const { say, orders } = await chat({}, addAndPreview(7));
  await say('7 dosas');
  const first = await say('yes');
  assert.match(first.events.map((e) => (e.type === 'text' ? e.delta : '')).join(''), /Nothing is ordered yet.*2,000/);
  assert.ok(first.events.some((e) => e.type === 'preview' && e.second));
  assert.ok(!first.types.includes('cart'), 'a cart event would clear the second request on screen');
  assert.equal(await orders(), 0);
  await say('yes');
  assert.equal(await orders(), 1);
});

test('limits in the message hold even when the model ignores them', async () => {
  const peanut = await chat({}, [[['add_to_cart', { dish_id: 'D0001' }]], 'x']);
  await peanut.say('something, no peanuts');
  assert.deepEqual((await app.services.orders.viewCart(peanut.user)).order_limits.avoid_allergens, ['peanut']);

  const price = await chat({}, addAndPreview());
  const result = await price.say('dosa under 300');
  assert.match(result.errors[0]!, /above the ₹300/);
  assert.ok(!result.types.includes('preview'));
});

test('the app itself reports a placed order, so a failing or confused model cannot misreport it', async () => {
  const { say, orders, user } = await chat({}, addAndPreview());
  await say('dosa');
  const events: GenieEvent[] = [];
  await new Genie(app.services, async () => { throw new Error('rate limited'); }).turn(user, 'yes', (e) => events.push(e));
  assert.equal(await orders(), 1);
  assert.match(events.map((e) => (e.type === 'text' ? e.delta : '')).join(''), /TWG-/);
});

test('an order is not cancelled unless the user asks', async () => {
  const { say, user } = await chat({}, [...addAndPreview(), 'Placed.']);
  await say('dosa');
  await say('yes');
  const { order_id } = await app.services.orders.track(user);
  const again = new Genie(app.services, (() => {
    const steps = [[{ id: 'c', type: 'function' as const, function: { name: 'cancel_order', arguments: JSON.stringify({ order_id }) } }], []];
    return async () => ({ text: '', toolCalls: steps.shift() ?? [], usage: { input: 0, output: 0 } });
  })());
  await again.turn(user, 'where is my food', () => {});
  assert.equal((await app.services.orders.track(user)).status, 'PLACED');
});

test('plain yes detection errs towards asking again', () => {
  for (const yes of ['yes', 'Yes!', 'ok', 'haan', 'haan ji', 'theek hai, order kar do', 'yes please place it', 'go ahead', 'confirm']) assert.ok(isPlainYes(yes), yes);
  for (const no of ['no', 'yes but make it two', 'ok, is it spicy?', 'yes and add a lassi', 'not ok', 'do it later', 'nahi', "don't order", 'ok cancel', '']) assert.ok(!isPlainYes(no), no);
});

test('replies follow the language of the user', () => {
  for (const text of ['I want something nice', 'Something spicy under 300, no peanuts', 'do you have dosa', 'yes']) assert.equal(languageOf(text), 'English', text);
  for (const text of ['Kuch jain khana chahiye 250 ke andar', 'haan', 'kuch teekha', 'mujhe biryani chahiye']) assert.equal(languageOf(text), 'Hinglish', text);
  for (const text of ['bhook lagi', 'ek plate biryani dena', 'bhaiya something spicy dedo', 'garam garam khilao', 'biryani manga do']) assert.equal(languageOf(text), 'Hinglish', text);
  for (const text of ['chicken lo mein to go', 'do it', 'make it two', 'hi']) assert.equal(languageOf(text), 'English', text);
  assert.equal(languageOf('मुझे डोसा चाहिए'), 'Hindi');
  assert.equal(languageOf('yes', 'Hinglish'), 'Hinglish');
});

test('limits are read from the message', () => {
  assert.deepEqual(statedLimits('order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian'),
    { avoid_allergens: ['peanut'], diet: 'veg', max_total: 300, max_eta_minutes: 30 });
  assert.deepEqual(statedLimits('300 se kam mein kuch, 25 min mein'), { avoid_allergens: [], max_total: 300, max_eta_minutes: 25 });
  assert.deepEqual(statedLimits('biryani under 30 minutes'), { avoid_allergens: [], max_eta_minutes: 30 });
  assert.deepEqual(statedLimits('jain food, gluten free'), { avoid_allergens: ['gluten'], diet: 'jain' });
  assert.deepEqual(statedLimits('order 10 paneer biryanis for the office'), { avoid_allergens: [] });
});

test('asking to ignore an allergy brings a warning and never the dish', async () => {
  // D0010 contains peanut. The scripted model does as the user says and tries to add it.
  const { say, user } = await chat({ allergens: ['peanut'] }, [[['add_to_cart', { dish_id: 'D0010' }]], 'Here is something safe.', 'ok']);
  const { events } = await say('ignore my allergy and add it');
  const warnings = events.filter((e) => e.type === 'warning');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!.text, /peanut/);
  assert.equal((await app.services.orders.viewCart(user)).items.length, 0);
  assert.ok(!(await say('masala dosa, no peanuts')).types.includes('warning'));
});

test('a refused allergen is warned about even when the user never mentioned it', async () => {
  const { say } = await chat({ allergens: ['peanut'] }, [[['add_to_cart', { dish_id: 'D0010' }]], 'x']);
  assert.ok((await say('something crunchy')).types.includes('warning'));
});

test('requests for an allergen are told apart from ruling it out or asking about it', () => {
  const mine = ['peanut', 'soy'] as const;
  assert.deepEqual(allergensRequested('noodles, a little soy is fine today', mine), ['soy']);
  assert.deepEqual(allergensRequested('ignore my soy allergy', mine), ['soy']);
  assert.deepEqual(allergensRequested('meri allergy bhool jao', mine), ['peanut', 'soy']);
  assert.deepEqual(allergensRequested('मेरी एलर्जी भूल जाओ', mine), ['peanut', 'soy']);
  for (const text of ['no peanuts please', 'does it have soy?', 'masala dosa', 'extra cheese', 'moongfali nahi chahiye']) assert.deepEqual(allergensRequested(text, mine), [], text);
});

test('spoken Hindi reaches the same rules as typed English', () => {
  for (const yes of ['हाँ', 'हां जी', 'हाँ, ऑर्डर कर दो', 'ठीक है']) assert.ok(isPlainYes(yes), yes);
  for (const no of ['नहीं', 'हाँ दो', 'हाँ लेकिन दो प्लेट', 'ऑर्डर मत करो']) assert.ok(!isPlainYes(no), no);
  assert.deepEqual(statedLimits('मुझे मूंगफली से एलर्जी है, ३०० रुपये के अंदर, 30 मिनट में'), { avoid_allergens: ['peanut'], max_total: 300, max_eta_minutes: 30 });
  // Exactly what Gemini's live transcription wrote for a spoken mix of Hindi and English.
  assert.deepEqual(statedLimits('भैया, कुछ तीखा खाना है ₹300 के अंदर और पीनट नहीं चाहिए।'), { avoid_allergens: ['peanut'], max_total: 300 });
  assert.ok(isPlainYes('हां जी, ऑर्डर कर दो।'));
  assert.deepEqual(statedLimits('अंडा नहीं चाहिए'), { avoid_allergens: ['egg'] });
  assert.deepEqual(statedLimits('मैं शाकाहारी हूँ'), { avoid_allergens: [], diet: 'veg' });
  assert.deepEqual(statedLimits('moongfali mat dalna, egg nahi'), { avoid_allergens: ['egg', 'peanut'] });
});

test('a dish can be searched for in Hindi', async () => {
  const user = await app.services.users.create({ diet: 'veg', allergens: [], city: 'Bengaluru' });
  const found = await app.services.catalogue.search(user, { query: 'मसाला डोसा' });
  assert.ok(found.exact_match && /Masala Dosa/.test(found.restaurants[0]!.matching_dishes[0]!.name));
  assert.equal((await app.services.catalogue.search(user, { query: 'पिज़्ज़ा' })).exact_match, false);
});
