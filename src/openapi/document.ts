import { z } from 'zod';
import { healthSchema, statusSchema } from '../http/status.js';

const json = (schema: z.ZodType, description: string) => {
  const body = z.toJSONSchema(schema);
  delete body.$schema;
  return { description, content: { 'application/json': { schema: body } } };
};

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
  },
};
