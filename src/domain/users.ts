import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Db } from '../db/db.ts';
import { DomainError } from './errors.ts';
import type { GoogleIdentity } from './google.ts';
import { CITIES, resolveCity } from './geo.ts';
import { normaliseAllergens, type Allergen, type Diet } from './safety.ts';

export interface User {
  id: string;
  email: string | null;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: Allergen[];
  budget: number | null;
  phone: string | null;
}

export interface ProfileInput {
  name?: string;
  city: string;
  address?: string;
  lat?: number;
  lng?: number;
  diet: Diet;
  allergens: string[];
  budget?: number | null;
  phone?: string | null;
}

const COLUMNS = 'id, email, name, city, address, lat, lng, diet, allergens, budget, phone';
const TOKEN_DAYS = { session: 7, mcp: 90, eval: 7 } as const;

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt, 64)).toString('hex')}`;
}

async function checkPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await derive(password, Buffer.from(salt!, 'hex'), 64), Buffer.from(hash!, 'hex'));
}

// Compared against when the email is unknown, so response time does not reveal which emails exist.
const decoyHash = hashPassword(randomUUID());

function location(input: ProfileInput) {
  const city = resolveCity(input.city);
  if (!city) throw new DomainError('UNKNOWN_CITY', `Twiggy delivers in ${Object.keys(CITIES).join(', ')}.`, {}, 400);
  const point = input.lat !== undefined && input.lng !== undefined ? { lat: input.lat, lng: input.lng } : CITIES[city]!;
  return { city, ...point, address: input.address?.trim() || `${city} city centre` };
}

export class Users {
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  async create(profile: ProfileInput, credentials?: { email: string; password?: string; googleSub?: string }): Promise<User> {
    const where = location(profile);
    const rows = await this.db.query<User>(
      `INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, phone, google_sub)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (email) DO NOTHING RETURNING ${COLUMNS}`,
      [randomUUID(), credentials?.email.trim().toLowerCase() ?? null, credentials?.password ? await hashPassword(credentials.password) : null,
        profile.name?.trim() || 'Guest', where.city, where.address, where.lat, where.lng, profile.diet,
        normaliseAllergens(profile.allergens), profile.budget ?? null, profile.phone ?? null, credentials?.googleSub ?? null],
    );
    if (!rows[0]) throw new DomainError('EMAIL_TAKEN', 'An account with this email already exists.', {}, 409);
    return rows[0];
  }

  async login(email: string, password: string): Promise<User> {
    const [row] = await this.db.query<User & { password_hash: string }>(
      `SELECT ${COLUMNS}, password_hash FROM users WHERE email = $1`, [email.trim().toLowerCase()]);
    const valid = await checkPassword(password, row?.password_hash ?? (await decoyHash));
    if (!row || !valid) throw new DomainError('BAD_CREDENTIALS', 'Email or password is incorrect.', {}, 401);
    const { password_hash: _, ...user } = row;
    return user;
  }

  /** Returns undefined for a newcomer who still has to give a city, diet and allergies. */
  async withGoogle(google: GoogleIdentity, profile?: ProfileInput): Promise<{ user: User; claimed: boolean } | undefined> {
    const [known] = await this.db.query<User>(`SELECT ${COLUMNS} FROM users WHERE google_sub = $1`, [google.sub]);
    if (known) return { user: known, claimed: false };

    const [sameEmail] = await this.db.query('SELECT 1 FROM users WHERE email = $1', [google.email]);
    if (sameEmail) {
      if (!google.ownsEmail) throw new DomainError('USE_PASSWORD', 'This email already has an account. Log in with its password.', {}, 409);
      // Password sign-ups are not verified, so someone else may have made this account. The proven owner takes it over
      // and every earlier way in is closed.
      const [user] = await this.db.query<User>(
        `WITH owner AS (UPDATE users SET google_sub = $1, password_hash = NULL WHERE email = $2 AND google_sub IS NULL RETURNING ${COLUMNS}),
           no_tokens AS (DELETE FROM tokens WHERE user_id IN (SELECT id FROM owner)),
           no_chat AS (DELETE FROM chats WHERE user_id IN (SELECT id FROM owner))
         SELECT * FROM owner`, [google.sub, google.email]);
      if (!user) throw new DomainError('EMAIL_TAKEN', 'This email belongs to another Google account.', {}, 409);
      return { user, claimed: true };
    }
    return profile && { user: await this.create(profile, { email: google.email, googleSub: google.sub }), claimed: false };
  }

  async updateProfile(userId: string, profile: ProfileInput): Promise<User> {
    const where = location(profile);
    const [user] = await this.db.query<User>(
      `UPDATE users SET name = $2, city = $3, address = $4, lat = $5, lng = $6, diet = $7, allergens = $8, budget = $9, phone = $10
       WHERE id = $1 RETURNING ${COLUMNS}`,
      [userId, profile.name?.trim() || 'Guest', where.city, where.address, where.lat, where.lng, profile.diet,
        normaliseAllergens(profile.allergens), profile.budget ?? null, profile.phone ?? null],
    );
    return user!;
  }

  async issueToken(userId: string, kind: keyof typeof TOKEN_DAYS): Promise<string> {
    const token = `twg_${randomBytes(32).toString('base64url')}`;
    await this.db.query(
      `INSERT INTO tokens (hash, user_id, kind, expires_at) VALUES ($1, $2, $3, now() + make_interval(days => $4))`,
      [hashToken(token), userId, kind, TOKEN_DAYS[kind]]);
    return token;
  }

  async byToken(token: string, kinds: readonly (keyof typeof TOKEN_DAYS)[]): Promise<User | undefined> {
    const [user] = await this.db.query<User>(
      `SELECT ${COLUMNS.split(', ').map((c) => `u.${c}`).join(', ')} FROM tokens t JOIN users u ON u.id = t.user_id
       WHERE t.hash = $1 AND t.kind = ANY($2) AND t.expires_at > now()`, [hashToken(token), kinds]);
    return user;
  }

  revokeToken = (token: string) => this.db.query('DELETE FROM tokens WHERE hash = $1', [hashToken(token)]);
  /** Issuing a new MCP token replaces the old one, so a leaked token can be cut off. */
  revokeKind = (userId: string, kind: keyof typeof TOKEN_DAYS) =>
    this.db.query('DELETE FROM tokens WHERE user_id = $1 AND kind = $2', [userId, kind]);
}
