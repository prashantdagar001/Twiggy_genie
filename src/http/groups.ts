import type { Express, Request, RequestHandler, Response } from 'express';
import { config } from '../config.ts';
import { DomainError } from '../domain/errors.ts';
import type { User } from '../domain/users.ts';
import type { Services } from '../services.ts';
import { cookieValue, requireSameOrigin } from './cookies.ts';
import { groupItemSchema, groupSchema, guestSchema } from './schemas.ts';
import { eventStream } from './sse.ts';

const cookieName = (code: string) => `twiggy_guest_${code}`;
const codeOf = (req: Request) => {
  const code = String(req.params.code);
  if (!/^[\w-]{12}$/.test(code)) throw new DomainError('GROUP_NOT_FOUND', 'This group link does not exist. Ask your friend for a new one.', {}, 404);
  return code;
};

/** Host routes need an account. Friends only need the link; joining gives them a cookie that is valid for that group alone. */
export function groupRoutes(app: Express, { groups, orders }: Services, auth: RequestHandler, limit: RequestHandler) {
  const host = (res: Response): User => res.locals.user;
  app.get('/api/groups/mine', auth, async (_req, res) => res.json(await groups.mine(host(res))));
  app.post('/api/groups', auth, async (req, res) => res.status(201).json(await groups.create(host(res), groupSchema.parse(req.body ?? {}).restaurant_id)));
  app.delete('/api/groups/mine', auth, async (_req, res) => {
    await groups.close(host(res));
    res.status(204).end();
  });
  app.delete('/api/groups/mine/members/:id', auth, async (req, res) => {
    await groups.removeMember(host(res), String(req.params.id));
    res.status(204).end();
  });

  app.get('/api/groups/:code', limit, async (req, res) => {
    const code = codeOf(req);
    res.json(await groups.view(code, cookieValue(req, cookieName(code))));
  });
  app.post('/api/groups/:code/join', limit, requireSameOrigin, async (req, res) => {
    const code = codeOf(req);
    const token = await groups.join(code, guestSchema.parse(req.body));
    res.cookie(cookieName(code), token, { httpOnly: true, sameSite: 'lax', secure: config.production, path: `/api/groups/${code}`, maxAge: 86_400_000 });
    res.status(201).json(await groups.view(code, token));
  });
  app.put('/api/groups/:code/items/:dishId', limit, requireSameOrigin, async (req, res) => {
    const code = codeOf(req);
    res.json(await groups.setItem(code, cookieValue(req, cookieName(code)) ?? '', String(req.params.dishId), groupItemSchema.parse(req.body).quantity));
  });
  /** Tells a friend's page to refresh: someone changed the order, or the kitchen did. */
  app.get('/api/groups/:code/events', limit, async (req, res) => {
    const code = codeOf(req);
    const hostId = await groups.hostOf(code);
    if (!hostId) throw new DomainError('GROUP_NOT_FOUND', 'This group link does not exist.', {}, 404);
    const onGroup = (e: { code: string }) => { if (e.code === code) send({ changed: true }); };
    const onStatus = (e: { userId: string }) => { if (e.userId === hostId) send({ changed: true }); };
    const send = eventStream(res, () => orders.events.off('group', onGroup).off('status', onStatus));
    orders.events.on('group', onGroup).on('status', onStatus);
  });
}
