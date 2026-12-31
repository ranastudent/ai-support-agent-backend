import { describe, expect, it } from 'vitest';
import { readDay, readInStock, readPhone, readTaka } from '../../src/csv/cells.js';
import { MAX_ROWS, readTable, writeTable } from '../../src/csv/table.js';

const COLUMNS = { name: ['Name', 'নাম'], total: ['Total', 'total taka'] } as const;
const read = (text: string | Buffer) => readTable(Buffer.from(text), COLUMNS, ['name']);

describe('a CSV file', () => {
  it('is read from any spreadsheet, whatever its columns are called', () => {
    const rows = [
      { line: 2, cells: { name: 'Tea', total: '90' } },
      { line: 4, cells: { name: 'Cup', total: '' } },
    ];
    expect(read('\uFEFFname,TOTAL (taka)\r\nTea,90\r\n\r\nCup,\r\n').rows).toEqual(rows);
    expect(read('নাম;Total\nTea;90\n;\nCup;\n').rows).toEqual(rows);
    const excel = Buffer.from('\uFEFFName\tTotal\nTea\t90\n\nCup\t\n', 'utf16le');
    expect(readTable(excel, COLUMNS, ['name']).rows).toEqual(rows);
  });

  it('says which columns mean nothing, and which one is missing or twice', () => {
    expect(read('Name,Colour\nTea,green').ignoredColumns).toEqual(['Colour']);
    expect(() => read('Total\n90')).toThrow('needs a column "Name"');
    expect(() => read('Name,নাম\nTea,চা')).toThrow('Two columns of this file mean "Name"');
  });

  it('is refused when it cannot be right', () => {
    expect(() => read('Name')).toThrow('at least one more row');
    expect(() => read('')).toThrow('at least one more row');
    expect(() => read(Buffer.from([0x4e, 0xff, 0x0a, 0x41]))).toThrow('CSV UTF-8');
    expect(() => read('Name\n"Tea')).toThrow('damaged');
    expect(() => read(`Name\n${'Tea\n'.repeat(MAX_ROWS + 1)}`)).toThrow('rows at most');
  });

  it('never holds a formula, and is the same after it is read again', () => {
    const names = [
      '=HYPERLINK("http://bad")',
      '-1+1',
      '@SUM(A1)',
      'Tea, "green"',
      'চা',
      '+8801712345678',
    ];
    const text = writeTable(
      COLUMNS,
      names.map((name) => ({ name, total: null })),
    );
    expect(text).toContain(`"'=HYPERLINK(""http://bad"")"`);
    expect(text).toContain('\r\n+8801712345678,');
    expect(read(text).rows.map(({ cells }) => cells.name)).toEqual(names);
  });
});

describe('cells', () => {
  it('reads amounts, phone numbers, days and stock as shops write them', () => {
    expect(['৳ 1,250', '1250.00', '১২৫০ টাকা', '1250 Tk', '1250/-'].map(readTaka)).toEqual(
      Array(5).fill(1250),
    );
    expect(['12.5', 'free', '-5', ''].map(readTaka)).toEqual(['12.5', 'free', '-5', '']);
    expect(['1712345678', '০১৭১২৩৪৫৬৭৮'].map(readPhone)).toEqual(['01712345678', '01712345678']);
    expect(
      ['2027-01-05', '5/1/2027', '05.01.27', '৫/১/২০২৭', '05/01/2027 14:30'].map(readDay),
    ).toEqual(Array(5).fill('2027-01-05'));
    expect(['31/02/2027', 'soon', '1/13/2027'].map(readDay)).toEqual([null, null, null]);
    expect(['Yes', '12', 'আছে', '0', 'Sold out', 'maybe'].map(readInStock)).toEqual([
      true,
      true,
      true,
      false,
      false,
      undefined,
    ]);
  });
});
