import { z } from 'zod';
import { accountSchema, loginSchema, sessionSchema, signupSchema } from '../auth/schemas.js';
import { errorSchema } from '../http/errors.js';
import { healthSchema, statusSchema } from '../http/status.js';

function toBody(schema: z.ZodType, io: 'input' | 'output') {
  const body = z.toJSONSchema(schema, { io });
  delete body.$schema;
  return { 'application/json': { schema: body } };
}

const json = (schema: z.ZodType, description: string) => ({
  description,
  content: toBody(schema, 'output'),
});
const input = (schema: z.ZodType) => ({ required: true, content: toBody(schema, 'input') });
const error = (description: string) => json(errorSchema, description);

const refreshCookie = [{ refreshCookie: [] }];

/** Describes the public API. The frontend generates its types from this. */
export const openApiDocument = {
  openapi: '3.1.0',
  info: { title: 'AI Support Agent API', version: '1' },
  paths: {
    '/health': {
      get: {
        operationId: 'getHealth',
        summary: 'Is the server process running?',
        responses: { 200: json(healthSchema, 'The server is running') },
      },
    },
    '/api/v1/status': {
      get: {
        operationId: 'getStatus',
        summary: 'Are the services behind the API reachable?',
        responses: {
          200: json(statusSchema, 'Everything needed is reachable'),
          503: json(statusSchema, 'Something is down'),
        },
      },
    },
    '/api/v1/auth/signup': {
      post: {
        operationId: 'signUp',
        summary: 'Create a business and its owner, and log in',
        requestBody: input(signupSchema),
        responses: {
          201: json(sessionSchema, 'Created. Also sets the refresh cookie.'),
          400: error('A field is missing or wrong'),
          409: error('The email already has an account'),
          429: error('Too many attempts'),
        },
      },
    },
    '/api/v1/auth/login': {
      post: {
        operationId: 'logIn',
        summary: 'Log in',
        requestBody: input(loginSchema),
        responses: {
          200: json(sessionSchema, 'Logged in. Also sets the refresh cookie.'),
          400: error('A field is missing or wrong'),
          401: error('Wrong email or password'),
          429: error('Too many attempts'),
        },
      },
    },
    '/api/v1/auth/refresh': {
      post: {
        operationId: 'refreshSession',
        summary: 'Get a new access token with the refresh cookie',
        security: refreshCookie,
        responses: {
          200: json(sessionSchema, 'A new access token, and a new refresh cookie'),
          401: error('The session is over'),
        },
      },
    },
    '/api/v1/auth/logout': {
      post: {
        operationId: 'logOut',
        summary: 'End this login',
        security: refreshCookie,
        responses: { 204: { description: 'Logged out' } },
      },
    },
    '/api/v1/me': {
      get: {
        operationId: 'getAccount',
        summary: 'The logged-in user and business',
        security: [{ accessToken: [] }],
        responses: {
          200: json(accountSchema, 'The account'),
          401: error('Not logged in'),
        },
      },
    },
  },
  components: {
    securitySchemes: {
      accessToken: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      refreshCookie: { type: 'apiKey', in: 'cookie', name: 'refresh_token' },
    },
  },
};
