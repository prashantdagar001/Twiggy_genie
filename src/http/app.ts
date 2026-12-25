import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.ts';
import { DomainError } from '../domain/errors.ts';
import type { User } from '../domain/users.ts';
import { mcpRoutes } from '../mcp/route.ts';
import type { Services } from '../services.ts';
import { cartItemSchema, evalSchema, loginSchema, placeSchema, profileSchema, quantitySchema, searchQuerySchema, signupSchema } from './schemas.ts';

const COOKIE = 'twiggy_session';
const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: config.production, path: '/' } as const;

const sessionToken = (req: Request) =>
  req.headers.cookie?.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
export const bearerToken = (req: Request) => /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];

export const currentUser = (res: Response): User => res.locals.user;
const limiter = (perMinute: number) => rateLimit({
  windowMs: 60_000, limit: perMinute, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again in a minute.' } },
});

/** The web app signs in with a cookie; scripts may use a bearer token instead. */
export const requireUser = ({ users }: Services) => async (req: Request, res: Response, next: NextFunction) => {
  const cookie = sessionToken(req);
  const bearer = bearerToken(req);
  // A cookie is sent by the browser on its own, so cookie-authenticated writes must come from our own pages.
  if (!bearer && !['GET', 'HEAD'].includes(req.method) && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) {
    throw new DomainError('BAD_ORIGIN', 'Cross-site request refused.', {}, 403);
  }
  const user = bearer ? await users.byToken(bearer, ['session', 'mcp', 'eval']) : cookie ? await users.byToken(cookie, ['session']) : undefined;
  if (!user) throw new DomainError('UNAUTHENTICATED', 'Log in first.', {}, 401);
  res.locals.user = user;
  next();
};

export function createApp(services: Services, extraRoutes?: (app: express.Express) => void) {
  const { users, catalogue, orders, db } = services;
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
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
  const signIn = async (res: Response, user: User, status = 200) => {
    res.cookie(COOKIE, await users.issueToken(user.id, 'session'), { ...cookieOptions, maxAge: 7 * 86_400_000 });
    res.status(status).json({ user });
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
  app.post('/api/auth/logout', auth, async (req, res) => {
    const token = sessionToken(req);
    if (token) await users.revokeToken(token);
    res.clearCookie(COOKIE, cookieOptions).status(204).end();
  });

  app.get('/api/me', auth, (_req, res) => res.json({ user: currentUser(res) }));
  app.put('/api/me', auth, async (req, res) => res.json({ user: await users.updateProfile(currentUser(res).id, profileSchema.parse(req.body)) }));
  app.post('/api/me/mcp-token', auth, async (_req, res) => {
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
  app.get('/api/orders/latest', auth, async (_req, res) => res.json(await orders.track(currentUser(res))));
  app.get('/api/orders/:id', auth, async (req, res) => res.json(await orders.track(currentUser(res), String(req.params.id))));
  app.post('/api/orders/:id/cancel', auth, async (req, res) => res.json(await orders.cancel(currentUser(res), String(req.params.id))));

  /** Pushes every status change of this user's orders. */
  app.get('/api/events', auth, (_req, res) => {
    const user = currentUser(res);
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
    res.write(': connected\n\n');
    const send = (event: { orderId: string; userId: string; status: string }) => {
      if (event.userId === user.id) res.write(`data: ${JSON.stringify({ order_id: event.orderId, status: event.status })}\n\n`);
    };
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25_000);
    orders.events.on('status', send);
    res.on('close', () => {
      clearInterval(heartbeat);
      orders.events.off('status', send);
    });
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
