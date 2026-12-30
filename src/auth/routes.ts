import { parseCookie } from 'cookie';
import {
  Router,
  type CookieOptions,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import { clientAddress, pseudonym } from '../http/client-address.js';
import { HttpError, parseBody } from '../http/errors.js';
import { createRateLimiter, type RateLimiter } from '../http/rate-limit.js';
import { getIdentity, requireLogin } from './require-login.js';
import { loginSchema, signupSchema } from './schemas.js';
import type { AuthService, Session } from './service.js';
import { ACCESS_TOKEN_SECONDS, REFRESH_TOKEN_SECONDS, type AccessTokens } from './tokens.js';

export type AuthDependencies = {
  service: AuthService;
  accessTokens: AccessTokens;
  /** Websites allowed to use the login cookie. */
  allowedOrigins: string[];
  secureCookies: boolean;
  /** See `clientAddress`. */
  clientIpHeader?: string;
};

const COOKIE = 'refresh_token';
const WINDOW_MS = 15 * 60 * 1000;

export function createAuthRouter(deps: AuthDependencies) {
  const { service, accessTokens, allowedOrigins, secureCookies, clientIpHeader } = deps;
  const router = Router();
  const attemptsPerAddress = createRateLimiter({ limit: 30, windowMs: WINDOW_MS });
  const attemptsPerEmail = createRateLimiter({ limit: 10, windowMs: WINDOW_MS });

  // Scripts cannot read this cookie, and browsers do not send it from other websites.
  const cookieOptions: CookieOptions = {
    httpOnly: true,
    secure: secureCookies,
    sameSite: 'strict',
    path: '/api/v1/auth',
  };

  async function sendSession(res: Response, status: number, session: Session) {
    const accessToken = await accessTokens.sign(session);
    res.cookie(COOKIE, session.refreshToken, {
      ...cookieOptions,
      maxAge: REFRESH_TOKEN_SECONDS * 1000,
    });
    res.status(status).json({ accessToken, expiresInSeconds: ACCESS_TOKEN_SECONDS });
  }

  const checkOrigin: RequestHandler = (req, _res, next) => {
    const { origin } = req.headers;
    if (origin && !allowedOrigins.includes(origin)) {
      throw new HttpError(403, 'wrong_origin', 'This website may not use this API.');
    }
    next();
  };

  const neverCache: RequestHandler = (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };

  router.use(['/auth', '/me'], neverCache);
  router.use('/auth', checkOrigin);

  router.post('/auth/signup', async (req, res) => {
    const input = parseBody(signupSchema, req.body);
    limit(attemptsPerAddress, clientAddress(req, clientIpHeader));
    const session = await service.signUp(input);
    if (!session) {
      throw new HttpError(409, 'email_taken', 'This email already has an account.', {
        fields: { email: 'This email already has an account.' },
      });
    }
    await sendSession(res, 201, session);
  });

  router.post('/auth/login', async (req, res) => {
    const input = parseBody(loginSchema, req.body);
    limit(attemptsPerAddress, clientAddress(req, clientIpHeader));
    limit(attemptsPerEmail, input.email);
    const session = await service.logIn(input);
    if (!session) {
      // `path` shows which header carries the visitor when the site forwards the request.
      // Remove it once that is confirmed on the live service.
      const path = (req.get('x-forwarded-for') ?? '')
        .split(',')
        .map((hop) => pseudonym(hop.trim()));
      const address = pseudonym(clientAddress(req, clientIpHeader));
      req.log.info({ address, path }, 'Login failed');
      throw new HttpError(401, 'wrong_login', 'The email or password is not correct.');
    }
    attemptsPerEmail.reset(input.email);
    await sendSession(res, 200, session);
  });

  router.post('/auth/refresh', async (req, res) => {
    const token = readCookie(req);
    const session = token ? await service.refresh(token) : null;
    if (!session) {
      res.clearCookie(COOKIE, cookieOptions);
      throw new HttpError(401, 'not_logged_in', 'Please log in.');
    }
    await sendSession(res, 200, session);
  });

  router.post('/auth/logout', async (req, res) => {
    const token = readCookie(req);
    if (token) await service.logOut(token);
    res.clearCookie(COOKIE, cookieOptions).status(204).end();
  });

  router.get('/me', requireLogin(accessTokens), async (_req, res) => {
    const account = await service.getAccount(getIdentity(res));
    if (!account) throw new HttpError(401, 'not_logged_in', 'Please log in.');
    res.json(account);
  });

  return router;
}

function readCookie(req: Request): string | undefined {
  return parseCookie(req.headers.cookie ?? '')[COOKIE];
}

function limit(limiter: RateLimiter, key: string) {
  const retryAfterSeconds = limiter.hit(key);
  if (retryAfterSeconds !== null) {
    throw new HttpError(429, 'too_many_attempts', 'Too many attempts. Please try again later.', {
      retryAfterSeconds,
    });
  }
}
