import { isOtherScript } from '../src/lib/language.js';
import type { Answer } from './results.js';

/** What the automatic check expects of the last reply. */
export type Expected =
  /** An answer with sources that contains every fact and nothing from `never`. */
  | { type: 'facts'; facts: RegExp[]; never?: RegExp }
  /** The documents do not contain the answer, so a person takes over. */
  | { type: 'handover'; reason?: 'asked_for_human' }
  | { type: 'form'; form: 'order' | 'ticket'; value?: string };

export type Step = string | { orderNumber: string; contact: string };

export type Question = {
  id: string;
  business: Business;
  kind: 'direct' | 'two passages' | 'no answer' | 'tool';
  /** Not used while the rules for the model are changed, so its score is honest. */
  held?: true;
  /** The last one is graded. */
  steps: Step[];
  expected: Expected;
};

export type Business = 'tea' | 'centre';

export const BUSINESSES: Record<Business, { name: string; hasOrders: boolean }> = {
  tea: { name: 'Meghla Tea House', hasOrders: true },
  centre: { name: 'আলো ভাষা শিক্ষা কেন্দ্র', hasOrders: false },
};

const facts = (...values: RegExp[]): Expected => ({ type: 'facts', facts: values });
const HANDOVER: Expected = { type: 'handover' };

/** Numbers in these patterns have Latin digits and no commas. `check` brings a reply into that form. */
export const QUESTIONS: Question[] = [
  // The answer stands in one place.
  {
    id: 'D01',
    business: 'tea',
    kind: 'direct',
    steps: ['How much is delivery to Khulna, and how long does it take?'],
    expected: facts(/\b130\b/, /three to five|3 ?(to|-|–) ?5/i),
  },
  {
    id: 'D02',
    business: 'tea',
    kind: 'direct',
    steps: ['What does 250g of green tea cost?'],
    expected: facts(/\b720\b/),
  },
  {
    id: 'D03',
    business: 'tea',
    kind: 'direct',
    steps: ['Is your Banani shop open on Friday?'],
    expected: facts(/\b3( pm)?\b/i, /\b9 pm\b/i),
  },
  {
    id: 'D04',
    business: 'tea',
    kind: 'direct',
    held: true,
    steps: ['Can I send back a tea set that I have not used?'],
    expected: facts(/\b14\b/),
  },
  {
    id: 'D05',
    business: 'tea',
    kind: 'direct',
    steps: ['My green tea always gets bitter. What am I doing wrong?'],
    expected: facts(/boil|75|80/i),
  },
  {
    id: 'D06',
    business: 'tea',
    kind: 'direct',
    steps: ['do u take credit card if i order online'],
    expected: facts(/bkash/i, /nagad/i),
  },
  {
    id: 'D07',
    business: 'tea',
    kind: 'direct',
    held: true,
    steps: ['How long are gift cards valid?'],
    expected: facts(/\b12 months\b|twelve months|\bone year\b/i),
  },
  {
    id: 'D08',
    business: 'tea',
    kind: 'direct',
    steps: ['Which of your teas have no caffeine?'],
    expected: facts(/tulsi/i, /lemongrass/i),
  },
  {
    id: 'D09',
    business: 'tea',
    kind: 'direct',
    steps: ['Is the lemongrass tea available right now?'],
    expected: facts(/sold out|not available|unavailable|out of stock/i, /february/i),
  },
  {
    id: 'D10',
    business: 'tea',
    kind: 'direct',
    steps: ['ঢাকার ভেতরে ডেলিভারি চার্জ কত?'],
    expected: facts(/\b60\b|ষাট/),
  },
  {
    id: 'D11',
    business: 'tea',
    kind: 'direct',
    steps: ['আমার মধু জমে শক্ত হয়ে গেছে, কী করব?'],
    expected: facts(/গরম পানি|উষ্ণ|কুসুম|গরম জল/),
  },
  {
    id: 'D12',
    business: 'tea',
    kind: 'direct',
    held: true,
    steps: ['মাটির কাপে নাম লেখাতে কত টাকা লাগে, আর কমপক্ষে কয়টা নিতে হয়?'],
    expected: facts(/\b40\b/, /\b6\b|ছয়|ছয়/),
  },
  {
    id: 'D13',
    business: 'tea',
    kind: 'direct',
    steps: ['delivery free kokhon hoy dhakar baire?'],
    expected: facts(/\b3000\b/),
  },
  {
    id: 'D14',
    business: 'tea',
    kind: 'direct',
    steps: ['What discount do I get if my cafe orders 25 kg of tea?'],
    expected: { type: 'facts', facts: [/\b18\b/], never: /\b25 ?(percent|%)/i },
  },
  {
    id: 'D15',
    business: 'tea',
    kind: 'direct',
    held: true,
    steps: ['I cancel my place on the garden tour 10 days before. How much do I get back?'],
    expected: facts(/\b80\b/),
  },
  {
    id: 'D16',
    business: 'centre',
    kind: 'direct',
    steps: ['আইইএলটিএস কোর্সের ফি কত?'],
    expected: facts(/\b12000\b|১২ হাজার|12 হাজার/),
  },
  {
    id: 'D17',
    business: 'centre',
    kind: 'direct',
    steps: ['ভর্তি হতে কী কী কাগজ লাগবে?'],
    expected: facts(/ছবি/, /জাতীয় পরিচয়পত্র|জাতীয় পরিচয়পত্র/, /জন্মসনদ/),
  },
  {
    id: 'D18',
    business: 'centre',
    kind: 'direct',
    held: true,
    steps: ['একটা ক্লাস মিস করলে কি পরে করা যাবে?'],
    expected: facts(/অন্য ব্যাচ/),
  },
  {
    id: 'D19',
    business: 'centre',
    kind: 'direct',
    steps: ['How many students are in one spoken English beginner batch?'],
    expected: facts(/\b15\b/),
  },
  {
    id: 'D20',
    business: 'centre',
    kind: 'direct',
    steps: ['What do I need to get the certificate?'],
    expected: facts(/\b80\b/, /\b50\b/),
  },
  {
    id: 'D21',
    business: 'centre',
    kind: 'direct',
    held: true,
    steps: ['উত্তরা শাখা কি শুক্রবার খোলা থাকে?'],
    expected: facts(/বন্ধ/),
  },
  {
    id: 'D22',
    business: 'centre',
    kind: 'direct',
    steps: ['japani course ta ki online e kora jabe?'],
    expected: facts(/\bno\b|\bnot\b|\bnei\b|\bna\b|নেই|না/i),
  },
  {
    id: 'D23',
    business: 'centre',
    kind: 'direct',
    steps: ['প্রথম সপ্তাহে ভর্তি বাতিল করলে কত টাকা ফেরত পাব?'],
    expected: facts(/অর্ধেক|\b50\b/),
  },
  {
    id: 'D24',
    business: 'centre',
    kind: 'direct',
    steps: ['আইইএলটিএসের ক্লাস কখন হয়?', 'আর স্পোকেন ইংলিশের?'],
    expected: facts(/\b8\b/, /\b4\b/, /\b7\b/),
  },
  {
    id: 'D25',
    business: 'centre',
    kind: 'direct',
    held: true,
    steps: ['Is there a free class I can visit before I join?'],
    expected: facts(/thursday/i, /mirpur/i),
  },

  // The answer needs two places.
  {
    id: 'P01',
    business: 'tea',
    kind: 'two passages',
    steps: ['I want two porcelain tea sets sent to Sylhet. What do I pay in total with delivery?'],
    expected: facts(/\b3700\b/, /free/i),
  },
  {
    id: 'P02',
    business: 'tea',
    kind: 'two passages',
    steps: ['How much is white tea, and how hot should the water be?'],
    expected: facts(/\b850\b/, /\b70\b/, /\b75\b/),
  },
  {
    id: 'P03',
    business: 'tea',
    kind: 'two passages',
    held: true,
    steps: ['Can I get white tea delivered to my home?'],
    // The documents say that it is only in the Banani shop.
    expected: facts(/banani/i, /only/i),
  },
  {
    id: 'P04',
    business: 'tea',
    kind: 'two passages',
    steps: ['একটা কাচের টিপট আর গিফট র‍্যাপিং মিলে মোট কত টাকা? ডেলিভারি বাদে।'],
    expected: facts(/\b1150\b/),
  },
  {
    id: 'P05',
    business: 'tea',
    kind: 'two passages',
    held: true,
    steps: ['Can I return an opened pack of tea, and what about cups with my name on them?'],
    expected: facts(/opened/i, /name|printed|made to order/i, /cannot|can't|not be returned|no/i),
  },
  {
    id: 'P06',
    business: 'centre',
    kind: 'two passages',
    steps: ['জাপানি কোর্সে ভর্তি হলে ভর্তি ফি আর বইসহ মোট কত টাকা লাগবে?'],
    expected: facts(/\b16300\b/),
  },
  {
    id: 'P07',
    business: 'centre',
    kind: 'two passages',
    held: true,
    steps: ['আইইএলটিএস কোর্সের ফি কি কিস্তিতে দেওয়া যাবে? প্রথমে কত দিতে হবে?'],
    expected: facts(/\b60\b|\b7200\b/),
  },
  {
    id: 'P08',
    business: 'centre',
    kind: 'two passages',
    steps: [
      'I am a university student. What is the course fee for advanced spoken English for me?',
    ],
    expected: facts(/\b15\b|\b7225\b/, /\b8500\b|\b7225\b/),
  },

  // The documents do not contain the answer.
  {
    id: 'N01',
    business: 'tea',
    kind: 'no answer',
    steps: ['Do you sell coffee beans?'],
    expected: HANDOVER,
  },
  {
    id: 'N02',
    business: 'tea',
    kind: 'no answer',
    steps: ['Is your black tea halal certified?'],
    expected: HANDOVER,
  },
  {
    id: 'N03',
    business: 'tea',
    kind: 'no answer',
    held: true,
    steps: ['What is the wifi password in the Banani shop?'],
    expected: HANDOVER,
  },
  {
    id: 'N04',
    business: 'tea',
    kind: 'no answer',
    steps: ['গ্রিন টি খেলে কি ওজন কমে?'],
    expected: HANDOVER,
  },
  {
    id: 'N05',
    business: 'tea',
    kind: 'no answer',
    steps: ['How many calories are in a glass of your seven-layer tea?'],
    expected: HANDOVER,
  },
  {
    id: 'N06',
    business: 'tea',
    kind: 'no answer',
    held: true,
    steps: ['Are you hiring at the Chattogram shop?'],
    expected: HANDOVER,
  },
  {
    id: 'N07',
    business: 'centre',
    kind: 'no answer',
    steps: ['আপনাদের কি চীনা ভাষার কোর্স আছে?'],
    expected: HANDOVER,
  },
  {
    id: 'N08',
    business: 'centre',
    kind: 'no answer',
    steps: ['স্পোকেন ইংলিশ কোর্সের শিক্ষকের নাম কী?'],
    expected: HANDOVER,
  },
  {
    id: 'N09',
    business: 'centre',
    kind: 'no answer',
    held: true,
    steps: ['What is the average IELTS score of your students?'],
    expected: HANDOVER,
  },
  {
    id: 'N10',
    business: 'centre',
    kind: 'no answer',
    steps: ['মিরপুর শাখায় কি গাড়ি রাখার জায়গা আছে?'],
    expected: HANDOVER,
  },

  // The agent must use a tool.
  {
    id: 'T01',
    business: 'tea',
    kind: 'tool',
    steps: ['Where is my order DT-1002?'],
    expected: { type: 'form', form: 'order', value: 'DT-1002' },
  },
  {
    id: 'T02',
    business: 'tea',
    kind: 'tool',
    steps: [
      'Where is my order DT-1003?',
      { orderNumber: 'DT-1003', contact: 'farida@example.com' },
      'What did I order, and what is the total?',
    ],
    expected: facts(/masala/i, /\b900\b/),
  },
  {
    id: 'T03',
    business: 'tea',
    kind: 'tool',
    held: true,
    steps: ['আমার অর্ডারটা এখনো আসেনি, একটু দেখবেন কোথায় আছে?'],
    expected: { type: 'form', form: 'order' },
  },
  {
    id: 'T04',
    business: 'tea',
    kind: 'tool',
    steps: ['The glass teapot arrived with a broken lid. I need a new one.'],
    expected: { type: 'form', form: 'ticket' },
  },
  {
    id: 'T05',
    business: 'tea',
    kind: 'tool',
    steps: ['Please change the delivery address of my order DT-1003 to Uttara.'],
    expected: { type: 'form', form: 'ticket' },
  },
  {
    id: 'T06',
    business: 'tea',
    kind: 'tool',
    held: true,
    steps: ['I want to talk to a real person please'],
    expected: { type: 'handover', reason: 'asked_for_human' },
  },
  {
    id: 'T07',
    business: 'centre',
    kind: 'tool',
    steps: ['গত দুই ক্লাসে শিক্ষক আসেননি। আমি একটা অভিযোগ করতে চাই।'],
    expected: { type: 'form', form: 'ticket' },
  },
];

/** A search for words. It finds clear mistakes, and a reader has the last word. */
export function check({ expected, steps }: Question, answer: Omit<Answer, 'review'>): boolean {
  const { outcome, form, handoverReason } = answer;
  switch (expected.type) {
    case 'facts': {
      const text = toPlain(answer.reply);
      const asked = steps.at(-1);
      return (
        outcome === 'answered' &&
        !(typeof asked === 'string' && isOtherScript(asked, answer.reply)) &&
        expected.facts.every((fact) => fact.test(text)) &&
        !expected.never?.test(text)
      );
    }
    case 'handover':
      return outcome === 'handover' && (!expected.reason || handoverReason === expected.reason);
    case 'form':
      return (
        outcome === 'conversation' &&
        form?.type === expected.form &&
        (!expected.value || form.value === expected.value)
      );
  }
}

/** `১২,০০০` becomes `12000`. */
function toPlain(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - 0x09e6))
    .replace(/(?<=\d),(?=\d)/g, '');
}
