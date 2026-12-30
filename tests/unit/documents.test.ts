import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentInfo } from '../../src/documents/schemas.js';
import type { DocumentService } from '../../src/documents/service.js';
import { createLogger } from '../../src/lib/logger.js';
import { accessTokens, buildApp } from '../build-app.js';

const document = { id: crypto.randomUUID(), status: 'pending' } as DocumentInfo;
const add = vi.fn<DocumentService['add']>();
const wakeRunner = vi.fn<() => void>();
const service = { add } as Partial<DocumentService> as DocumentService;
let app: ReturnType<typeof buildApp>;
let tenantId: string;

beforeEach(() => {
  vi.resetAllMocks();
  add.mockResolvedValue(document);
  app = buildApp({ documents: { service, wakeRunner } });
  tenantId = crypto.randomUUID();
});

const authorization = async (tenant = tenantId) =>
  `Bearer ${await accessTokens.sign({ userId: crypto.randomUUID(), tenantId: tenant })}`;
const upload = async (body: string | Buffer = 'hello', filename = 'a.txt', tenant = tenantId) =>
  request(app)
    .post('/api/v1/documents')
    .query({ filename })
    .set('Authorization', await authorization(tenant))
    .set('Content-Type', 'application/octet-stream')
    .send(body);

describe('POST /documents', () => {
  it('stores the file for the tenant of the login and wakes the runner', async () => {
    const bytes = Buffer.from([1, 2, 3]);
    expect((await upload(bytes, 'menu.pdf')).status).toBe(201);
    expect(add).toHaveBeenCalledWith(tenantId, { filename: 'menu.pdf', type: 'pdf', bytes });
    expect(wakeRunner).toHaveBeenCalledOnce();
  });

  it('accepts exactly 10 MB and no more', async () => {
    expect((await upload(Buffer.alloc(10 * 1024 * 1024))).status).toBe(201);
    const tooLarge = await upload(Buffer.alloc(10 * 1024 * 1024 + 1));
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.body).toMatchObject({ error: { code: 'file_too_large' } });
  });

  it('needs a login, a filename and a known type', async () => {
    const anonymous = await request(app).post('/api/v1/documents?filename=a.txt').send('x');
    expect(anonymous.status).toBe(401);
    const unnamed = await request(app)
      .post('/api/v1/documents')
      .set('Authorization', await authorization());
    expect(unnamed.status).toBe(400);
    expect((await upload('x', 'photo.png')).status).toBe(415);
    expect(add).not.toHaveBeenCalled();
  });

  it('says so when no AI provider is set up', async () => {
    app = buildApp({ documents: { service, wakeRunner: null } });
    const reply = await upload();
    expect(reply.status).toBe(503);
    expect(reply.body).toMatchObject({ error: { code: 'documents_unavailable' } });
  });

  it('allows 10 uploads per hour for each business', async () => {
    for (let i = 0; i < 10; i++) expect((await upload()).status).toBe(201);
    const refused = await upload();
    expect(refused.status).toBe(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(3000);
    expect((await upload('x', 'a.txt', crypto.randomUUID())).status).toBe(201);
  });

  it('reads at most three files at once', async () => {
    let finish = () => {};
    add.mockReturnValue(new Promise((resolve) => (finish = () => resolve(document))));
    const running = [upload(), upload(), upload()];
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(3));
    expect((await upload()).body).toMatchObject({ error: { code: 'uploads_busy' } });
    finish();
    await Promise.all(running);
    expect((await upload()).status).toBe(201);
  });

  it('logs neither the filename nor the content', async () => {
    let logs = '';
    const destination = { write: (line: string) => void (logs += line) };
    const logger = createLogger({ level: 'info', destination });
    app = buildApp({ logger, documents: { service, wakeRunner } });
    await upload('private-content', 'private-name.txt');
    expect(logs).toContain(document.id);
    expect(logs).not.toContain('private-');
  });
});

it('answers 404 for an id that is not an id', async () => {
  const reply = await request(app)
    .delete('/api/v1/documents/1')
    .set('Authorization', await authorization());
  expect(reply.status).toBe(404);
});
