import { CsvError, parse } from 'csv-parse/sync';
import { problem } from './problems.js';

/** Turns each row into "column: value" lines, so that a row makes sense on its own. */
export function readCsv(text: string): string {
  const [header = [], ...rows] = parseRows(text);
  if (rows.length === 0) throw problem('csv_no_rows');

  // Spreadsheets often add empty columns at the end.
  while (header.at(-1) === '') header.pop();
  if (header.includes('') || new Set(header).size !== header.length) throw problem('csv_header');
  if (rows.some((row) => row.slice(header.length).some(Boolean))) throw problem('csv_damaged');

  // An empty line is the first place where text is split, so a row stays in one piece.
  return rows
    .map((row) =>
      header
        .map((name, i) => (row[i] ? `${name}: ${row[i]}` : ''))
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n');
}

function parseRows(text: string): string[][] {
  try {
    const rows = parse(text, {
      delimiter: findDelimiter(text),
      relax_column_count: true,
      skip_empty_lines: true,
      skip_records_with_empty_values: true,
    });
    return rows.map((row) => row.map((cell) => cell.replace(/\s+/g, ' ').trim()));
  } catch (error) {
    if (error instanceof CsvError) throw problem('csv_damaged');
    throw error;
  }
}

/** Excel uses ";" in many countries. The first row shows what the file uses. */
function findDelimiter(text: string): string {
  const firstLine = text.trimStart().split('\n', 1)[0] ?? '';
  const count = (delimiter: string) => firstLine.split(delimiter).length;
  return [',', ';', '\t'].reduce((best, next) => (count(next) > count(best) ? next : best));
}
