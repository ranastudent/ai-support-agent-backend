import type { RequestHandler, Response } from 'express';
import { HttpError } from '../http/errors.js';
import type { AccessTokens, Identity } from './tokens.js';

/** Lets a request through only with a valid access token. */
export function requireLogin(accessTokens: AccessTokens): RequestHandler {
  return async (req, res, next) => {
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const identity = token ? await accessTokens.verify(token) : null;
    if (!identity) throw new HttpError(401, 'not_logged_in', 'Please log in.');
    res.locals.identity = identity;
    next();
  };
}

/** Use only in routes behind `requireLogin`. */
export function getIdentity(res: Response): Identity {
  const identity = res.locals.identity as Identity | undefined;
  if (!identity) throw new Error('This route is missing requireLogin');
  return identity;
}
