import { readFile, writeFile } from 'node:fs/promises';
import { openApiDocument } from '../src/openapi/document.js';

const file = new URL('../openapi.json', import.meta.url);
const expected = `${JSON.stringify(openApiDocument, null, 2)}\n`;

if (process.argv.includes('--check')) {
  const current = await readFile(file, 'utf8').catch(() => '');
  if (current !== expected) {
    process.stderr.write('openapi.json is out of date. Run: npm run openapi\n');
    process.exitCode = 1;
  }
} else {
  await writeFile(file, expected);
}
