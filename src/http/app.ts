import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.ts';
import { DomainError } from '../domain/errors.ts';
import type { GoogleSignIn } from '../domain/google.ts';
import type { User } from '../domain/users.ts';
import { mcpRoutes } from '../mcp/route.ts';
import type { Services } from '../services.ts';
import { cookieValue, requireSameOrigin } from './cookies.ts';
import { groupRoutes } from './groups.ts';
import { eventStream } from './sse.ts';
import { cartItemSchema, evalSchema, googleSchema, loginSchema, placeSchema, profileSchema, quantitySchema, searchQuerySchema, signupSchema } from './schemas.ts';

const COOKIE = 'twiggy_session';
const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: config.production, path: '/' } as const;

const sessionToken = (req: Request) => cookieValue(req, COOKIE);
export const bearerToken = (req: Request) => /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];

export const currentUser = (res: Response): User => res.locals.user;
const limiter = (perMinute: number) => rateLimit({
  windowMs: 60_000, limit: perMinute, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again in a minute.' } },
});

/** The web app signs in with a cookie; scripts may use a bearer token instead. */
export const requireUser = ({ users }: Services, bearerKinds: ('session' | 'mcp' | 'eval')[] = ['session', 'mcp', 'eval']) => async (req: Request, res: Response, next: NextFunction) => {
  const cookie = sessionToken(req);
  const bearer = bearerToken(req);
  if (!bearer && !['GET', 'HEAD'].includes(req.method)) requireSameOrigin(req, res, () => {});
  const user = bearer ? await users.byToken(bearer, bearerKinds) : cookie ? await users.byToken(cookie, ['session']) : undefined;
  if (!user) throw new DomainError('UNAUTHENTICATED', 'Log in first.', {}, 401);
  res.locals.user = user;
  next();
};

export function createApp(services: Services, extraRoutes?: (app: express.Express) => void, google?: GoogleSignIn) {
  const { users, catalogue, orders, db } = services;
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', // Google's button checks which site it is on, so it needs to see our origin (never the path).
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; frame-src https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com/gsi/ wss://generativelanguage.googleapis.com; media-src 'self' blob:; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data:; frame-ancestors 'none'",
    });
    next();
  });
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ ok: true });
  });
  app.use(mcpRoutes(services));

  const auth = requireUser(services);
  /** Assistants connected over MCP may order, but not read or change the profile that keeps the user safe. */
  const ownerOnly = requireUser(services, ['session', 'eval']);
  const signIn = async (res: Response, user: User, status = 200, extra: object = {}) => {
    res.cookie(COOKIE, await users.issueToken(user.id, 'session'), { ...cookieOptions, maxAge: 7 * 86_400_000 });
    res.status(status).json({ user, ...extra });
  };

  app.post('/api/eval/token', limiter(300), async (req, res) => {
    const profile = evalSchema.parse(req.body ?? {});
    const user = await users.create({ ...profile, name: 'Eval user' });
    res.status(201).json({ token: await users.issueToken(user.id, 'eval') });
  });
  app.post('/api/auth/signup', limiter(20), async (req, res) => {
    const { email, password, ...profile } = signupSchema.parse(req.body);
    await signIn(res, await users.create(profile, { email, password }), 201);
  });
  app.post('/api/auth/login', limiter(20), async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    await signIn(res, await users.login(email, password));
  });
  app.get('/api/config', (_req, res) => res.json({ google_client_id: google?.clientId ?? null }));
  app.post('/api/auth/google', limiter(20), async (req, res) => {
    if (!google) throw new DomainError('GOOGLE_NOT_CONFIGURED', 'Google sign-in is not set up here.', {}, 503);
    const { credential, profile } = googleSchema.parse(req.body);
    const identity = await google.verify(credential);
    const result = await users.withGoogle(identity, profile);
    if (!result) return void res.json({ needs_profile: true, name: identity.name, email: identity.email });
    await signIn(res, result.user, 200, { review_profile: result.claimed });
  });
  app.post('/api/auth/logout', auth, async (req, res) => {
    const token = sessionToken(req);
    if (token) await users.revokeToken(token);
    res.clearCookie(COOKIE, cookieOptions).status(204).end();
  });

  app.get('/api/me', ownerOnly, (_req, res) => res.json({ user: currentUser(res) }));
  app.put('/api/me', ownerOnly, async (req, res) => res.json({ user: await users.updateProfile(currentUser(res).id, profileSchema.parse(req.body)) }));
  app.post('/api/me/mcp-token', ownerOnly, async (_req, res) => {
    await users.revokeKind(currentUser(res).id, 'mcp');
    res.status(201).json({ token: await users.issueToken(currentUser(res).id, 'mcp') });
  });

  app.get('/api/restaurants', auth, async (req, res) => res.json(await catalogue.search(currentUser(res), searchQuerySchema.parse(req.query))));
  app.get('/api/restaurants/:id/menu', auth, async (req, res) => res.json(await catalogue.menu(currentUser(res), String(req.params.id))));

  app.get('/api/cart', auth, async (_req, res) => res.json(await orders.viewCart(currentUser(res))));
  app.delete('/api/cart', auth, async (_req, res) => {
    await orders.resetCart(currentUser(res));
    res.status(204).end();
  });
  app.post('/api/cart/items', auth, async (req, res) => {
    const { dish_id, quantity, replace_cart } = cartItemSchema.parse(req.body);
    res.json(await orders.addToCart(currentUser(res), dish_id, quantity, { replace_cart }));
  });
  app.put('/api/cart/items/:dishId', auth, async (req, res) =>
    res.json(await orders.updateCartItem(currentUser(res), String(req.params.dishId), quantitySchema.parse(req.body).quantity)));
  app.post('/api/cart/preview', auth, async (_req, res) => res.json(await orders.preview(currentUser(res))));

  app.post('/api/orders', auth, async (req, res) => res.status(201).json(await orders.place(currentUser(res), placeSchema.parse(req.body).confirmation_id)));
  app.get('/api/favourites', auth, async (_req, res) => res.json(await catalogue.favourites(currentUser(res))));
  for (const [method, on] of [['put', true], ['delete', false]] as const) {
    app[method]('/api/favourites/:dishId', auth, async (req, res) => {
      await catalogue.setFavourite(currentUser(res), String(req.params.dishId), on);
      res.status(204).end();
    });
  }

  app.get('/api/orders', auth, async (_req, res) => res.json(await orders.history(currentUser(res))));
  app.get('/api/orders/latest', auth, async (_req, res) => res.json(await orders.track(currentUser(res))));
  app.get('/api/orders/:id', auth, async (req, res) => res.json(await orders.track(currentUser(res), String(req.params.id))));
  app.post('/api/orders/:id/cancel', auth, async (req, res) => res.json(await orders.cancel(currentUser(res), String(req.params.id))));

  groupRoutes(app, services, auth, limiter(240));

  /** Pushes every status change of this user's orders, and changes friends make to their group order. */
  app.get('/api/events', auth, (_req, res) => {
    const user = currentUser(res);
    const onStatus = (e: { orderId: string; userId: string; status: string }) => { if (e.userId === user.id) send({ order_id: e.orderId, status: e.status }); };
    const onGroup = (e: { hostId: string }) => { if (e.hostId === user.id) send({ group: true }); };
    const send = eventStream(res, () => orders.events.off('status', onStatus).off('group', onGroup));
    orders.events.on('status', onStatus).on('group', onGroup);
  });

  extraRoutes?.(app);
  app.use('/api', (_req, _res) => {
    throw new DomainError('NOT_FOUND', 'No such endpoint.', {}, 404);
  });

  const web = fileURLToPath(new URL('../../dist', import.meta.url));
  if (existsSync(web)) {
    app.use(express.static(web));
    app.get('/{*path}', (_req, res) => res.sendFile('index.html', { root: web }));
  }

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    if (error instanceof DomainError) {
      return void res.status(error.status).json({ error: { code: error.code, message: error.message, ...error.details } });
    }
    if (error instanceof z.ZodError) {
      return void res.status(400).json({ error: { code: 'INVALID_INPUT', message: z.prettifyError(error) } });
    }
    const status = (error as { status?: number }).status;
    if (status && status < 500) return void res.status(status).json({ error: { code: 'BAD_REQUEST', message: 'The request could not be read.' } });
    console.error(error);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong on our side.' } });
  });
  return app;
}
