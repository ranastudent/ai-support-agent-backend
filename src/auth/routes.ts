import { parseCookie } from 'cookie';
import {
  Router,
  type CookieOptions,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import { clientAddresses, pseudonym } from '../http/client-address.js';
import { HttpError, parseBody } from '../http/errors.js';
import { createRateLimiter, enforceLimit } from '../http/rate-limit.js';
import type { GoogleIdentity, VerifyGoogle } from './google.js';
import { getIdentity, requireLogin } from './require-login.js';
import {
  googleJoinSchema,
  googleLinkSchema,
  googleLoginSchema,
  invitationQuerySchema,
  joinSchema,
  loginSchema,
  signupSchema,
} from './schemas.js';
import type { AuthService, Session } from './service.js';
import { ACCESS_TOKEN_SECONDS, REFRESH_TOKEN_SECONDS, type AccessTokens } from './tokens.js';

export type AuthDependencies = {
  service: AuthService;
  accessTokens: AccessTokens;
  /** Missing when login with Google is not set up. */
  verifyGoogle?: VerifyGoogle;
  /** Websites allowed to use the login cookie. */
  allowedOrigins: string[];
  secureCookies: boolean;
  /** See `clientAddresses`. */
  clientIpHeader?: string;
};

const COOKIE = 'refresh_token';
const WINDOW_MS = 15 * 60 * 1000;

export function createAuthRouter(deps: AuthDependencies) {
  const { service, accessTokens, verifyGoogle, allowedOrigins, secureCookies, clientIpHeader } =
    deps;
  const router = Router();
  const attemptsPerConnection = createRateLimiter({ limit: 300, windowMs: WINDOW_MS });
  const attemptsPerVisitor = createRateLimiter({ limit: 30, windowMs: WINDOW_MS });
  const attemptsPerEmail = createRateLimiter({ limit: 10, windowMs: WINDOW_MS });

  function limitCaller(req: Request) {
    const addresses = clientAddresses(req, clientIpHeader);
    enforceLimit(attemptsPerConnection, addresses.connection);
    enforceLimit(attemptsPerVisitor, addresses.visitor);
    return addresses;
  }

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

  const requireGoogle: RequestHandler = (_req, _res, next) => {
    if (!verifyGoogle) {
      throw new HttpError(503, 'google_unavailable', 'Login with Google is not available.');
    }
    next();
  };

  async function readGoogle(credential: string): Promise<GoogleIdentity> {
    const google = await verifyGoogle?.(credential);
    // Not 401: the website answers that by renewing the session.
    if (!google) {
      throw new HttpError(
        400,
        'google_login_invalid',
        'Google did not confirm this login. Please try again.',
      );
    }
    return google;
  }

  router.use(['/auth', '/me'], neverCache);
  router.use('/auth', checkOrigin);

  router.post('/auth/signup', async (req, res) => {
    const input = parseBody(signupSchema, req.body);
    limitCaller(req);
    const session = await service.signUp(input);
    if (!session) {
      throw new HttpError(409, 'email_taken', 'This email already has an account.', {
        fields: { email: 'This email already has an account.' },
      });
    }
    await sendSession(res, 201, session);
  });

  // The token is in the body and not in the address, so that no log holds it.
  router.post('/auth/invitation', async (req, res) => {
    const { token } = parseBody(invitationQuerySchema, req.body);
    limitCaller(req);
    const invitation = await service.getInvitation(token);
    if (!invitation) throw linkInvalid();
    res.json(invitation);
  });

  async function sendJoined(res: Response, joining: Awaited<ReturnType<AuthService['join']>>) {
    switch (joining.result) {
      case 'joined':
        return sendSession(res, 201, joining.session);
      case 'link_invalid':
        throw linkInvalid();
      case 'email_taken': {
        const message = 'This email already has an account here. Use another one.';
        throw new HttpError(409, 'email_taken', message, { fields: { email: message } });
      }
    }
  }

  router.post('/auth/join', async (req, res) => {
    const input = parseBody(joinSchema, req.body);
    limitCaller(req);
    await sendJoined(res, await service.join(input));
  });

  router.post('/auth/google/join', requireGoogle, async (req, res) => {
    const { token, credential } = parseBody(googleJoinSchema, req.body);
    limitCaller(req);
    await sendJoined(res, await service.joinWithGoogle(token, await readGoogle(credential)));
  });

  router.post('/auth/login', async (req, res) => {
    const input = parseBody(loginSchema, req.body);
    const { connection, visitor } = limitCaller(req);
    enforceLimit(attemptsPerEmail, input.email);
    const session = await service.logIn(input);
    if (!session) {
      req.log.info(
        { visitor: pseudonym(visitor), connection: pseudonym(connection) },
        'Login failed',
      );
      throw new HttpError(401, 'wrong_login', 'The email or password is not correct.');
    }
    attemptsPerEmail.reset(input.email);
    await sendSession(res, 200, session);
  });

  router.post('/auth/google', requireGoogle, async (req, res) => {
    const { credential, businessName } = parseBody(googleLoginSchema, req.body);
    limitCaller(req);
    const login = await service.logInWithGoogle(await readGoogle(credential), businessName);
    switch (login.result) {
      case 'logged_in':
        return sendSession(res, 200, login.session);
      case 'signed_up':
        return sendSession(res, 201, login.session);
      case 'needs_business_name':
        throw new HttpError(
          404,
          'google_account_new',
          'This Google account is new here. Enter the name of your business to continue.',
        );
      case 'email_has_password':
        throw new HttpError(
          409,
          'email_has_password',
          'This email already has an account. Log in with your password, then connect Google.',
        );
    }
  });

  router.post(
    '/auth/google/link',
    requireGoogle,
    requireLogin(accessTokens, 'staff'),
    async (req, res) => {
      const { credential } = parseBody(googleLinkSchema, req.body);
      limitCaller(req);
      const result = await service.linkGoogle(getIdentity(res), await readGoogle(credential));
      switch (result) {
        case 'linked':
          return res.status(204).end();
        case 'no_account':
          throw new HttpError(401, 'not_logged_in', 'Please log in.');
        case 'email_differs':
          throw new HttpError(
            409,
            'google_email_differs',
            'Choose the Google account that has the same email as this account.',
          );
        case 'has_other_google':
          throw new HttpError(
            409,
            'google_already_connected',
            'This account is already connected to another Google account.',
          );
        case 'google_in_use':
          throw new HttpError(
            409,
            'google_in_use',
            'This Google account is already used by another account.',
          );
      }
    },
  );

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

  router.get('/me', requireLogin(accessTokens, 'staff'), async (_req, res) => {
    const account = await service.getAccount(getIdentity(res));
    if (!account) throw new HttpError(401, 'not_logged_in', 'Please log in.');
    res.json(account);
  });

  return router;
}

const linkInvalid = () =>
  new HttpError(
    404,
    'invitation_invalid',
    'This link was used already, or it is too old. Ask the owner for a new one.',
  );

function readCookie(req: Request): string | undefined {
  return parseCookie(req.headers.cookie ?? '')[COOKIE];
}
