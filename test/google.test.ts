import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createGoogleSignIn } from '../src/domain/google.ts';
import { startApp } from './helpers.ts';

const CLIENT = 'our-client.apps.googleusercontent.com';
const real = await generateKeyPair('RS256');
const forged = await generateKeyPair('RS256');
let app: Awaited<ReturnType<typeof startApp>>;
before(async () => {
  app = await startApp(createGoogleSignIn(CLIENT, createLocalJWKSet({ keys: [{ ...await exportJWK(real.publicKey), alg: 'RS256' }] })));
});
after(() => app.stop());

const note = (claims: object, audience = CLIENT, key = real.privateKey, expires = '5m') =>
  new SignJWT({ email: 'asha@gmail.com', email_verified: true, name: 'Asha Rao', sub: 'g-1', ...claims } as never)
    .setProtectedHeader({ alg: 'RS256' }).setIssuer('https://accounts.google.com').setAudience(audience).setExpirationTime(expires).sign(key);
const post = async (path: string, body: object) => {
  const res = await fetch(app.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '' };
};
const profile = { name: 'Asha', city: 'Pune', address: 'FC Road', diet: 'veg', allergens: ['peanut'], phone: '+91 98765-43210' };

test('a newcomer gives a profile once, then signs in directly', async () => {
  const first = await post('/api/auth/google', { credential: await note({}) });
  assert.deepEqual(first.body, { needs_profile: true, name: 'Asha Rao', email: 'asha@gmail.com' });
  assert.equal(first.cookie, '');
  const joined = await post('/api/auth/google', { credential: await note({}), profile });
  assert.equal(joined.body.user.phone, '+919876543210');
  assert.ok(joined.cookie);
  const again = await post('/api/auth/google', { credential: await note({ email: 'asha.new@gmail.com' }) });
  assert.equal(again.body.user.id, joined.body.user.id, 'the Google id identifies the person, not the email');
});

test('forged, expired, unverified and foreign notes are refused', async () => {
  const bad = [note({}, 'other-site.apps.googleusercontent.com'), note({}, CLIENT, forged.privateKey), note({}, CLIENT, real.privateKey, '-5m'), note({ email_verified: false }), Promise.resolve('nonsense')];
  for (const credential of await Promise.all(bad)) assert.equal((await post('/api/auth/google', { credential })).status, 401);
});

test('the proven owner takes over an account made with their email, and old ways in are closed', async () => {
  const squatter = await post('/api/auth/signup', { ...profile, email: 'ravi@gmail.com', password: 'squatter1' });
  const owner = await post('/api/auth/google', { credential: await note({ sub: 'g-2', email: 'ravi@gmail.com' }) });
  assert.equal(owner.body.review_profile, true);
  assert.equal((await post('/api/auth/login', { email: 'ravi@gmail.com', password: 'squatter1' })).status, 401);
  assert.equal((await fetch(`${app.url}/api/me`, { headers: { cookie: squatter.cookie } })).status, 401);
  assert.equal((await fetch(`${app.url}/api/me`, { headers: { cookie: owner.cookie } })).status, 200);
});

test('an address Google does not vouch for cannot take over an account', async () => {
  await post('/api/auth/signup', { ...profile, email: 'mina@example.com', password: 'minas-pass' });
  assert.equal((await post('/api/auth/google', { credential: await note({ sub: 'g-3', email: 'mina@example.com' }) })).status, 409);
  assert.equal((await post('/api/auth/login', { email: 'mina@example.com', password: 'minas-pass' })).status, 200);
});

test('a wrong mobile number is refused and an empty one is fine', async () => {
  assert.equal((await post('/api/auth/signup', { ...profile, email: 'p1@example.com', password: 'long enough', phone: '12345' })).status, 400);
  assert.equal((await post('/api/auth/signup', { ...profile, email: 'p2@example.com', password: 'long enough', phone: '' })).body.user.phone, null);
});
