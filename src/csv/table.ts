import { CsvError, parse, type Info } from 'csv-parse/sync';
import { HttpError } from '../http/errors.js';

export const MAX_CSV_BYTES = 1024 * 1024;
export const MAX_ROWS = 2_000;

const PROBLEMS = {
  csv_too_large: [413, 'This file is larger than 1 MB. Split it into smaller files.'],
  csv_not_text: [
    422,
    'The letters in this file cannot be read. In Excel, save it as "CSV UTF-8 (Comma delimited)".',
  ],
  csv_damaged: [422, 'This CSV is damaged. Check its quotes.'],
  csv_no_rows: [422, 'This file needs a first row with column names and at least one more row.'],
  csv_too_many_rows: [422, `Use ${MAX_ROWS} rows at most. Split the file into smaller ones.`],
} as const satisfies Record<string, readonly [number, string]>;

export function csvProblem(code: keyof typeof PROBLEMS): HttpError {
  const [status, message] = PROBLEMS[code];
  return new HttpError(status, code, message);
}

/** For each field, the column names that shops use for it. The first one is used in a download. */
export type Columns<Key extends string> = Record<Key, readonly [string, ...string[]]>;
export type Row<Key extends string> = { line: number; cells: Partial<Record<Key, string>> };
export type Table<Key extends string> = { rows: Row<Key>[]; ignoredColumns: string[] };

/** "Total (taka)", "total_taka" and "Total Taka" are the same name. */
const simplify = (name: string) =>
  name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Mark}\p{Number}]/gu, '');

/** Reads a file from a spreadsheet. `required` are the columns without which no row makes sense. */
export function readTable<Key extends string>(
  bytes: Buffer,
  columns: Columns<Key>,
  required: readonly NoInfer<Key>[],
): Table<Key> {
  const [header, ...lines] = parseRows(decode(bytes));
  if (!header || lines.length === 0) throw csvProblem('csv_no_rows');
  if (lines.length > MAX_ROWS) throw csvProblem('csv_too_many_rows');

  const keys = Object.keys(columns) as Key[];
  const fields = header.cells.map((name) =>
    keys.find((key) => columns[key].some((known) => simplify(known) === simplify(name))),
  );
  for (const key of required) {
    if (!fields.includes(key)) {
      const name = columns[key][0];
      throw new HttpError(422, 'csv_column_missing', `This file needs a column "${name}".`);
    }
  }
  const twice = fields.find((key, index) => key && fields.indexOf(key) !== index);
  if (twice) {
    const name = columns[twice][0];
    throw new HttpError(422, 'csv_column_twice', `Two columns of this file mean "${name}".`);
  }
  return {
    ignoredColumns: header.cells.filter((name, index) => name !== '' && !fields[index]),
    rows: lines.map(({ line, cells }) => ({
      line,
      cells: Object.fromEntries(
        fields.flatMap((key, index) => (key ? [[key, cells[index] ?? '']] : [])),
      ) as Row<Key>['cells'],
    })),
  };
}

function decode(bytes: Buffer): string {
  // Excel calls this "Unicode Text".
  const encoding = bytes.length >= 2 && bytes.readUInt16BE(0) === 0xfffe ? 'utf-16le' : 'utf-8';
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw csvProblem('csv_not_text');
  }
}

function parseRows(text: string): { line: number; cells: string[] }[] {
  try {
    const records = parse(text, {
      delimiter: findDelimiter(text),
      relax_column_count: true,
      skip_empty_lines: true,
      skip_records_with_empty_values: true,
      info: true,
    }) as unknown as { info: Info; record: string[] }[];
    return records.map(({ info, record }) => ({
      line: info.lines,
      cells: record.map((cell) =>
        cell
          .replaceAll('\0', '')
          .replace(/\s+/g, ' ')
          .trim()
          // See `writeCell`.
          .replace(/^'(?=[=+@-])/, ''),
      ),
    }));
  } catch (error) {
    if (error instanceof CsvError) throw csvProblem('csv_damaged');
    throw error;
  }
}

/** Excel uses ";" in many countries. The first row shows what the file uses. */
export function findDelimiter(text: string): string {
  const firstLine = text.trimStart().split('\n', 1)[0] ?? '';
  const count = (delimiter: string) => firstLine.split(delimiter).length;
  return [',', ';', '\t'].reduce((best, next) => (count(next) > count(best) ? next : best));
}

/** The mark at the start tells Excel that the file has letters such as the Bengali ones. */
export function writeTable<Key extends string>(
  columns: Columns<Key>,
  rows: Record<NoInfer<Key>, string | number | null>[],
): string {
  const keys = Object.keys(columns) as Key[];
  const lines = [
    keys.map((key) => columns[key][0]),
    ...rows.map((row) => keys.map((key) => writeCell(row[key]))),
  ];
  return `\uFEFF${lines.map((line) => line.join(',')).join('\r\n')}\r\n`;
}

function writeCell(value: string | number | null): string {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  // A customer could write a formula into the address. A spreadsheet must not run it.
  const safe = /^[=+@\t\r-]/.test(value) && !/^\+?\d+$/.test(value) ? `'${value}` : value;
  return /[",;\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
