import type { Language } from '../lib/language.js';

const NOTE_EN =
  'An AI answers and can be wrong. Google processes the messages, so share nothing private.';
const NOTE_BN =
  'এখানে একটি AI উত্তর দেয়, আর তার ভুল হতে পারে। মেসেজগুলো Google-এর মাধ্যমে যায়, তাই ব্যক্তিগত কিছু লিখবেন না।';

/** What a channel says besides the replies of the chat itself. */
const TEXTS = {
  en: {
    text_only: 'I can only read text messages. Please write your question.',
    too_many: 'That was a lot of messages. Please try again in a few minutes.',
    order_not_found:
      'No order matches this number together with this email or phone number. Please check both and send them again.',
    failed: 'Something went wrong, and I could not answer. Please send your message again.',
  },
  bn: {
    text_only: 'আমি শুধু লেখা পড়তে পারি। আপনার প্রশ্নটা লিখে পাঠান।',
    too_many: 'অনেকগুলো মেসেজ এসেছে। কয়েক মিনিট পরে আবার চেষ্টা করুন।',
    order_not_found:
      'এই নম্বর আর এই ইমেইল বা ফোন মিলিয়ে কোনো অর্ডার পাওয়া যায়নি। দুটোই দেখে আবার পাঠান।',
    failed: 'একটা সমস্যা হয়েছে, উত্তর দিতে পারিনি। মেসেজটা আবার পাঠান।',
  },
} as const;

export const getChannelTexts = (language: Language) => TEXTS[language];

/** Sent before the customer has written anything, so in both languages. */
export const welcomeText = (businessName: string) =>
  [
    `Hello! Ask me anything about ${businessName}. ${NOTE_EN}`,
    `স্বাগতম! ${businessName} নিয়ে যা জানতে চান লিখুন। ${NOTE_BN}`,
  ].join('\n\n');

/** The free AI plan is not offered everywhere, and Telegram does not tell where someone is. */
export const INVITED_ONLY = [
  'This is a test bot. It answers only people who opened it with an invitation link.',
  'এটা একটা পরীক্ষামূলক বট। যারা আমন্ত্রণের লিংক দিয়ে এসেছেন, শুধু তাদের উত্তর দেয়।',
].join('\n\n');
