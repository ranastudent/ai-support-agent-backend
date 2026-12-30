import { describe, expect, it } from 'vitest';
import { getTestDatabaseUrl } from '../integration/test-database.js';

describe('getTestDatabaseUrl', () => {
  it('accepts a database whose name ends in _test', () => {
    const url = 'postgresql://u:p@localhost:5432/app_test?sslmode=require';
    expect(getTestDatabaseUrl(url)).toBe(url);
  });

  it('refuses any other database', () => {
    expect(() => getTestDatabaseUrl('postgresql://u:p@localhost:5432/neondb')).toThrow(/_test/);
  });
});
