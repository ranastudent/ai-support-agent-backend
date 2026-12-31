import type { RequestHandler, Response } from 'express';
import { HttpError } from '../http/errors.js';
import { mayAct, type Role } from './roles.js';
import type { AccessTokens, Identity } from './tokens.js';

/** Lets a request through only with a valid access token of someone with this role or a higher one. */
export function requireLogin(accessTokens: AccessTokens, role: Role): RequestHandler {
  const checkRole = requireRole(role);
  return async (req, res, next) => {
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const identity = token ? await accessTokens.verify(token) : null;
    if (!identity) throw new HttpError(401, 'not_logged_in', 'Please log in.');
    res.locals.identity = identity;
    await checkRole(req, res, next);
  };
}

/** For a single route that needs more than the rest of its router. Use it behind `requireLogin`. */
export function requireRole(role: Role): RequestHandler {
  return (_req, res, next) => {
    if (!mayAct(getIdentity(res).role, role)) {
      throw new HttpError(403, 'not_allowed', 'Your role does not allow this. Ask the owner.');
    }
    next();
  };
}

/** Use only in routes behind `requireLogin`. */
export function getIdentity(res: Response): Identity {
  const identity = res.locals.identity as Identity | undefined;
  if (!identity) throw new Error('This route is missing requireLogin');
  return identity;
}
