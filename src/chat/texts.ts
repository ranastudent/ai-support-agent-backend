import type { HandoverReason } from '../generated/prisma/client.js';
import type { Language } from '../lib/language.js';

/** Written by hand, so that a form or a handover never contains a claim of the model. */
const TEXTS = {
  en: {
    asked_for_human:
      'Of course. Leave your email or phone number below, and the team will contact you.',
    ai_unavailable:
      'I cannot answer right now. Leave your email or phone number below, and the team will get back to you.',
    daily_limit:
      'I have reached my limit for today. Leave your email or phone number below, and the team will get back to you.',
    unknown:
      'I am not sure about this. Leave your email or phone number below, and the team will get back to you.',
    order_form:
      'I can look that up. Enter the order number, and the email or phone number you ordered with.',
    purchase_form: 'Check your order below. You pay in cash when it arrives.',
    ticket_form:
      'I can pass this to the team. Check the message below, and add your email or phone number.',
    ticket_saved: (reference: string) =>
      `Thank you. Your request is with the team. Its number is ${reference}.`,
    order: (number: string) => `Order ${number}`,
    purchase: (items: string) => `I order ${items}.`,
    purchase_saved: (number: string, items: string, total: number) =>
      `Thank you! Your order is with the shop. Its number is ${number}: ${items}. You pay ${total} taka in cash, with the delivery. The shop will call you.`,
  },
  bn: {
    asked_for_human: 'অবশ্যই। নিচে আপনার ইমেইল বা ফোন নম্বর দিন, টিম আপনার সঙ্গে যোগাযোগ করবে।',
    ai_unavailable:
      'আমি এই মুহূর্তে উত্তর দিতে পারছি না। নিচে আপনার ইমেইল বা ফোন নম্বর দিন, টিম আপনাকে জানাবে।',
    daily_limit:
      'আজকের জন্য আমার উত্তর দেওয়ার সীমা শেষ। নিচে আপনার ইমেইল বা ফোন নম্বর দিন, টিম আপনাকে জানাবে।',
    unknown: 'এ বিষয়ে আমি নিশ্চিত নই। নিচে আপনার ইমেইল বা ফোন নম্বর দিন, টিম আপনাকে জানাবে।',
    order_form:
      'আমি দেখে দিচ্ছি। অর্ডার নম্বর, আর যে ইমেইল বা ফোন নম্বর দিয়ে অর্ডার করেছিলেন সেটা লিখুন।',
    purchase_form: 'নিচে অর্ডারটা দেখে নিন। পণ্য হাতে পেয়ে নগদ টাকা দেবেন।',
    ticket_form: 'আমি এটা টিমের কাছে পাঠাতে পারি। নিচের লেখাটা দেখে আপনার ইমেইল বা ফোন নম্বর দিন।',
    ticket_saved: (reference: string) =>
      `ধন্যবাদ। আপনার অনুরোধ টিমের কাছে পৌঁছেছে। এর নম্বর ${reference}।`,
    order: (number: string) => `অর্ডার ${number}`,
    purchase: (items: string) => `আমি অর্ডার করছি: ${items}।`,
    purchase_saved: (number: string, items: string, total: number) =>
      `ধন্যবাদ! আপনার অর্ডার দোকানে পৌঁছেছে। নম্বর ${number}: ${items}। ডেলিভারিসহ ${total} টাকা নগদ দেবেন। দোকান থেকে আপনাকে ফোন করা হবে।`,
  },
} as const;

export const getTexts = (language: Language) => TEXTS[language];

export function handoverText(reason: HandoverReason, language: Language): string {
  const texts = TEXTS[language];
  switch (reason) {
    case 'asked_for_human':
    case 'ai_unavailable':
    case 'daily_limit':
      return texts[reason];
    case 'not_in_documents':
    case 'not_supported':
      return texts.unknown;
  }
}
