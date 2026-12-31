import type { Database } from '../db/client.js';
import { withTenant } from '../db/tenant.js';

/** Few enough for the memory of a small server. */
const CONVERSATIONS_AT_ONCE = 50;

/**
 * Writes everything that the app knows about one business as JSON, piece by piece. Keys, password
 * hashes, recordings and pictures are not in it.
 */
export async function* exportBusiness(database: Database, tenantId: string) {
  const own = <T>(work: Parameters<typeof withTenant<T>>[2]) =>
    withTenant(database, tenantId, work);

  const business = await own((tx) =>
    tx.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: {
        name: true,
        createdAt: true,
        users: { select: { name: true, role: true, email: true, createdAt: true } },
        widget: {
          select: { title: true, welcomeMessage: true, color: true, allowedOrigins: true },
        },
        channels: { select: { channel: true, name: true, createdAt: true } },
        shopSettings: {
          select: { takesOrders: true, deliveryAreas: true, freeDeliveryFrom: true },
        },
        products: { select: { name: true, priceTaka: true, inStock: true } },
      },
    }),
  );
  yield `{"exportedAt":${JSON.stringify(new Date())},"business":${JSON.stringify(business)}`;

  const orders = await own((tx) =>
    tx.order.findMany({ omit: { id: true, tenantId: true }, orderBy: { createdAt: 'asc' } }),
  );
  yield `,"orders":${JSON.stringify(orders)},"documents":[`;

  const documents = await own((tx) =>
    tx.document.findMany({
      select: { id: true, filename: true, type: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    }),
  );
  for (const [index, { id, ...document }] of documents.entries()) {
    const chunks = await own((tx) =>
      tx.documentChunk.findMany({
        where: { documentId: id },
        select: { content: true },
        orderBy: { position: 'asc' },
      }),
    );
    const passages = chunks.map(({ content }) => content);
    yield `${index > 0 ? ',' : ''}${JSON.stringify({ ...document, passages })}`;
  }

  yield '],"conversations":[';
  let after: string | undefined;
  for (;;) {
    const conversations = await own((tx) =>
      tx.conversation.findMany({
        where: after ? { id: { gt: after } } : undefined,
        orderBy: { id: 'asc' },
        take: CONVERSATIONS_AT_ONCE,
        select: {
          id: true,
          channel: true,
          status: true,
          rating: true,
          ratingComment: true,
          createdAt: true,
          messages: {
            select: { role: true, content: true, createdAt: true },
            orderBy: { createdAt: 'asc' },
          },
          tickets: { select: { message: true, contact: true, status: true, createdAt: true } },
        },
      }),
    );
    const text = conversations.map((conversation) => JSON.stringify(conversation)).join(',');
    if (text) yield `${after ? ',' : ''}${text}`;
    if (conversations.length < CONVERSATIONS_AT_ONCE) break;
    after = conversations.at(-1)?.id;
  }
  yield ']}\n';
}
