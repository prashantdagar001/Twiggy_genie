import type { NextFunction, Request, Response } from 'express';
import { DomainError } from '../domain/errors.ts';

export const cookieValue = (req: Request, name: string) =>
  req.headers.cookie?.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

/** Browsers send cookies on their own, so cookie-authenticated writes must come from our own pages. */
export function requireSameOrigin(req: Request, _res: Response, next: NextFunction) {
  const { origin, host } = req.headers;
  if (origin && (!URL.canParse(origin) || new URL(origin).host !== host)) throw new DomainError('BAD_ORIGIN', 'Cross-site request refused.', {}, 403);
  next();
}
