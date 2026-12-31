import type { Router } from 'express';
import { getIdentity, requireRole } from '../auth/require-login.js';
import { parseBody } from '../http/errors.js';
import { createByteReader } from '../http/read-bytes.js';
import { importQuerySchema, type ImportResult } from './schemas.js';
import { csvProblem, MAX_CSV_BYTES } from './table.js';

type CsvService = {
  export: (tenantId: string) => Promise<string>;
  import: (tenantId: string, bytes: Buffer, onlyCheck: boolean) => Promise<ImportResult>;
};

const readFile = createByteReader(MAX_CSV_BYTES, () => csvProblem('csv_too_large'));

/**
 * Adds a download and an upload of a list. The router must ask for a login before. A whole
 * list has the phone numbers of all customers, so it needs a manager.
 */
export function addCsvRoutes(router: Router, path: string, service: CsvService) {
  router.get(`${path}/csv`, requireRole('manager'), async (_req, res) => {
    const text = await service.export(getIdentity(res).tenantId);
    res
      .type('text/csv')
      .attachment(`${path.split('/').at(-1) ?? ''}.csv`)
      .send(text);
  });

  router.post(`${path}/csv`, requireRole('manager'), async (req, res) => {
    const { check } = parseBody(importQuerySchema, req.query);
    const bytes = await readFile(req, res);
    res.json(await service.import(getIdentity(res).tenantId, bytes, check === 'true'));
  });
}
