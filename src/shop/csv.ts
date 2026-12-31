import { readInStock, readTaka } from '../csv/cells.js';
import { checkRows, sumUp } from '../csv/import.js';
import type { ImportResult } from '../csv/schemas.js';
import { readTable, writeTable, type Columns } from '../csv/table.js';
import type { TenantTransaction } from '../db/tenant.js';
import { MAX_PRODUCTS } from './problems.js';
import { productInputSchema, type Product } from './schemas.js';

const COLUMNS = {
  name: ['Name', 'product', 'product name', 'item', 'title', 'নাম', 'পণ্য', 'পণ্যের নাম'],
  priceTaka: ['Price', 'price taka', 'price in taka', 'price bdt', 'taka', 'দাম', 'মূল্য'],
  inStock: ['In stock', 'stock', 'available', 'quantity', 'qty', 'স্টক', 'আছে'],
} as const satisfies Columns<string>;

type Known = { name: string; priceTaka: number; inStock?: boolean };

export const writeProducts = (products: Product[]): string =>
  writeTable(
    COLUMNS,
    products.map((product) => ({ ...product, inStock: product.inStock ? 'yes' : 'no' })),
  );

/** Adds new products, and changes the price and stock of those with a known name. */
export async function importProducts(
  tx: TenantTransaction,
  tenantId: string,
  bytes: Buffer,
  onlyCheck: boolean,
): Promise<ImportResult> {
  const table = readTable(bytes, COLUMNS, ['name', 'priceTaka']);
  const known = new Map((await tx.product.findMany()).map((product) => [product.name, product]));
  let free = MAX_PRODUCTS - known.size;

  const checked = checkRows(
    table,
    (cells): { good: Known } | { problem: string } => {
      const inStock = cells.inStock ? readInStock(cells.inStock) : undefined;
      if (cells.inStock && inStock === undefined) {
        return {
          problem: `"In stock" must be yes, no or a number, not "${short(cells.inStock)}".`,
        };
      }
      const price = readTaka(cells.priceTaka ?? '');
      const result = productInputSchema.safeParse({ name: cells.name, priceTaka: price });
      if (!result.success) return { problem: result.error.issues[0]?.message ?? 'Wrong row.' };
      const { name, priceTaka } = result.data;
      if (!known.has(name) && free-- <= 0) {
        return { problem: `You can have ${MAX_PRODUCTS} products, so this one does not fit.` };
      }
      return { good: { name, priceTaka, inStock } };
    },
    ({ name }) => name,
  );

  const good = checked.flatMap((row) => ('good' in row ? [row.good] : []));
  const added = good.filter(({ name }) => !known.has(name));
  const changed = good.filter(({ name, priceTaka, inStock }) => {
    const now = known.get(name);
    return now && (now.priceTaka !== priceTaka || (inStock ?? now.inStock) !== now.inStock);
  });
  if (!onlyCheck) {
    await tx.product.createMany({ data: added.map((product) => ({ ...product, tenantId })) });
    for (const { name, priceTaka, inStock } of changed) {
      await tx.product.updateMany({ where: { name }, data: { priceTaka, inStock } });
    }
  }
  return sumUp(
    checked,
    {
      added: added.length,
      changed: changed.length,
      same: good.length - added.length - changed.length,
    },
    table.ignoredColumns,
    ({ name, priceTaka, inStock }) => ({
      Name: name,
      Price: `${priceTaka} taka`,
      'In stock': (inStock ?? known.get(name)?.inStock ?? true) ? 'yes' : 'no',
    }),
  );
}

const short = (text: string) => [...text].slice(0, 30).join('');
