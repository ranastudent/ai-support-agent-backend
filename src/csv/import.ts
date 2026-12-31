import type { ImportResult } from './schemas.js';
import type { Row, Table } from './table.js';

const PROBLEMS_SHOWN = 50;
const SAMPLE_SIZE = 5;

/** `Good` is what a row says when it is fine. */
export type Checked<Good> = { line: number; good: Good } | { line: number; problem: string };

/** Splits the rows into good ones and problems. A later row with the same key is a problem. */
export function checkRows<Key extends string, Good>(
  { rows }: Table<Key>,
  read: (cells: Row<Key>['cells']) => { good: Good } | { problem: string },
  keyOf: (good: Good) => string,
): Checked<Good>[] {
  const seen = new Map<string, number>();
  return rows.map(({ line, cells }) => {
    const result = read(cells);
    if ('problem' in result) return { line, ...result };
    const key = keyOf(result.good);
    const earlier = seen.get(key);
    if (earlier) return { line, problem: `"${key}" is already in line ${earlier}.` };
    seen.set(key, line);
    return { line, ...result };
  });
}

type Counts = Pick<ImportResult, 'added' | 'changed' | 'same'>;

export function sumUp<Good>(
  checked: Checked<Good>[],
  counts: Counts,
  ignoredColumns: string[],
  show: (good: Good) => Record<string, string>,
): ImportResult {
  const problems = checked.flatMap((row) =>
    'problem' in row ? [{ line: row.line, message: row.problem }] : [],
  );
  const good = checked.flatMap((row) => ('good' in row ? [row.good] : []));
  return {
    ...counts,
    leftOut: problems.length,
    problems: problems.slice(0, PROBLEMS_SHOWN),
    ignoredColumns: ignoredColumns.slice(0, 30).map((name) => name.slice(0, 60)),
    sample: good.slice(0, SAMPLE_SIZE).map(show),
  };
}
