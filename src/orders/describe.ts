import type { Order } from '../generated/prisma/client.js';
import type { Language } from '../lib/language.js';

const STATUS_TEXTS = {
  en: {
    new: 'received, and the shop will confirm it',
    processing: 'being prepared',
    shipped: 'on the way',
    delivered: 'delivered',
    cancelled: 'cancelled',
  },
  bn: {
    new: 'পাওয়া গেছে, দোকান নিশ্চিত করবে',
    processing: 'প্রস্তুত হচ্ছে',
    shipped: 'পথে আছে',
    delivered: 'পৌঁছে গেছে',
    cancelled: 'বাতিল হয়েছে',
  },
} as const;

/** `DT-1002`, `dt 1002` and `#DT-1002` are the same order. */
export function toOrderNumber(text: string): string {
  return text
    .normalize('NFKC')
    .toUpperCase()
    .replace(/^[\s#]+/, '')
    .trim()
    .replace(/\s+/g, '-');
}

function formatDay(date: Date, language: Language): string {
  const locale = language === 'bn' ? 'bn-BD' : 'en-GB';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(date);
}

/** Written by code, so the customer gets the exact data of the shop. */
export function writeOrderReply(order: Order, language: Language): string {
  const { number, items, expectedOn } = order;
  const status = STATUS_TEXTS[language][order.status];
  if (language === 'bn') {
    const day = expectedOn && ` সম্ভাব্য ডেলিভারি: ${formatDay(expectedOn, language)}।`;
    return `অর্ডার ${number} ${status}। পণ্য: ${items}।${day ?? ''}`;
  }
  const day = expectedOn && ` Expected delivery: ${formatDay(expectedOn, language)}.`;
  return `Order ${number} is ${status}. Items: ${items}.${day ?? ''}`;
}

/** What the model may read, and quote, after the customer proved that the order is theirs. */
export function describeOrder({ number, status, items, totalTaka, expectedOn }: Order): string {
  return [
    `Order number: ${number}`,
    `Order status: ${STATUS_TEXTS.en[status]}`,
    `Items: ${items}`,
    `Total: ${totalTaka} taka`,
    ...(expectedOn ? [`Expected delivery: ${formatDay(expectedOn, 'en')}`] : []),
  ].join('\n');
}
