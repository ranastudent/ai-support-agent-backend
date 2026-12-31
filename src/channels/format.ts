import type { MessageInfo } from '../chat/schemas.js';
import { readContact, toLatinDigits } from '../lib/contact.js';

/**
 * Writes a reply as plain text. A website shows a form for an order or a ticket. A messenger has
 * no forms, so the customer types the contact, and `readFormAnswer` finds it.
 */
export function formatReply({ text, form, sources }: MessageInfo, maxLength: number): string {
  const parts = [text];
  if (form?.value && form.type !== 'purchase')
    parts.push(form.type === 'ticket' ? `“${form.value}”` : form.value);
  for (const { document, page, quote } of sources) {
    parts.push(`“${quote}”\n${page === null ? document : `${document}, page ${page}`}`);
  }
  const whole = parts.join('\n\n');
  const letters = [...whole];
  return whole.length <= maxLength ? whole : `${letters.slice(0, maxLength / 2).join('')}…`;
}

export type FormAnswer =
  | { type: 'order'; orderNumber: string; contact: string }
  | { type: 'ticket'; message: string; contact: string };

const EMAIL = /[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+/;
const PHONE = /\+?\d[\d\s().-]{5,}\d/;
const ORDER_NUMBER = /\b[a-z]{1,5}[\s-]?\d{2,}\b/i;
/** Shorter words around a contact are only "my email is". */
const MIN_ADDITION = 25;

/**
 * Reads the answer to a form that was just shown. Returns null when the customer wrote something
 * else, which is then a normal message. The contact is never saved in the conversation and never
 * reaches the AI service.
 */
export function readFormAnswer(
  form: NonNullable<MessageInfo['form']>,
  typed: string,
  question: string,
): FormAnswer | null {
  // This one is filled in on a page.
  if (form.type === 'purchase') return null;
  const text = toLatinDigits(typed.normalize('NFKC'));
  const email = EMAIL.exec(text)?.[0].replace(/[.!?।]+$/, '');
  // An order number is not a part of the phone number after it.
  const number = email
    ? ORDER_NUMBER.exec(text.replace(email, ' '))?.[0]
    : ORDER_NUMBER.exec(text)?.[0];
  const phone = email ? undefined : PHONE.exec(number ? text.replace(number, ' ') : text)?.[0];
  const contact = email ?? phone?.trim();
  if (!contact || !readContact(contact)) return null;

  if (form.type === 'order') {
    const orderNumber = number ?? form.value;
    return orderNumber ? { type: 'order', orderNumber, contact } : null;
  }
  const rest = text.replace(contact, ' ').replace(/\s+/g, ' ').trim();
  const request = form.value ?? question;
  const message = rest.length >= MIN_ADDITION ? `${request}\n${rest}` : request;
  return { type: 'ticket', message: message.slice(0, 1000), contact };
}
