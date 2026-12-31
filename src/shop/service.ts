import type { ImportResult } from '../csv/schemas.js';
import type { Database } from '../db/client.js';
import { withTenant, type TenantTransaction } from '../db/tenant.js';
import { Prisma, type Product as ProductRow } from '../generated/prisma/client.js';
import { importProducts, writeProducts } from './csv.js';
import { MAX_PRODUCTS, shopProblem } from './problems.js';
import type { Product, ProductInput, Shop, ShopSettings } from './schemas.js';

/** What the owner sells, and where they deliver. */
export function createShopService(database: Database) {
  return {
    get: (tenantId: string): Promise<Shop> => withTenant(database, tenantId, readShop),

    async saveSettings(tenantId: string, settings: ShopSettings): Promise<void> {
      await withTenant(database, tenantId, (tx) =>
        tx.shopSettings.upsert({
          where: { tenantId },
          create: { tenantId, ...settings },
          update: settings,
        }),
      );
    },

    addProduct(tenantId: string, input: ProductInput): Promise<Product> {
      return withUniqueName(() =>
        withTenant(database, tenantId, async (tx) => {
          if ((await tx.product.count()) >= MAX_PRODUCTS) throw shopProblem('product_limit');
          return toProduct(await tx.product.create({ data: { tenantId, ...input } }));
        }),
      );
    },

    async changeProduct(tenantId: string, id: string, input: ProductInput): Promise<void> {
      const { count } = await withUniqueName(() =>
        withTenant(database, tenantId, (tx) =>
          tx.product.updateMany({ where: { id }, data: input }),
        ),
      );
      if (count === 0) throw shopProblem('product_not_found');
    },

    export: (tenantId: string): Promise<string> =>
      withTenant(database, tenantId, async (tx) => writeProducts((await readShop(tx)).products)),

    import: (tenantId: string, bytes: Buffer, onlyCheck: boolean): Promise<ImportResult> =>
      withTenant(database, tenantId, (tx) => importProducts(tx, tenantId, bytes, onlyCheck)),

    /** Orders keep their own text, so they stay as they are. */
    async removeProduct(tenantId: string, id: string): Promise<void> {
      const { count } = await withTenant(database, tenantId, (tx) =>
        tx.product.deleteMany({ where: { id } }),
      );
      if (count === 0) throw shopProblem('product_not_found');
    },
  };
}

export type ShopService = ReturnType<typeof createShopService>;

export async function readShop(tx: TenantTransaction): Promise<Shop> {
  const settings = await tx.shopSettings.findFirst();
  const products = await tx.product.findMany({ orderBy: { name: 'asc' } });
  return {
    takesOrders: settings?.takesOrders ?? false,
    deliveryAreas: (settings?.deliveryAreas ?? []) as Shop['deliveryAreas'],
    freeDeliveryFrom: settings?.freeDeliveryFrom ?? null,
    products: products.map(toProduct),
  };
}

const toProduct = ({ id, name, priceTaka, inStock }: ProductRow): Product => ({
  id,
  name,
  priceTaka,
  inStock,
});

async function withUniqueName<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const isTaken = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
    throw isTaken ? shopProblem('product_exists') : error;
  }
}
