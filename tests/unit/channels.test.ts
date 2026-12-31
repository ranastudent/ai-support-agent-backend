import { describe, expect, it } from 'vitest';
import { formatReply, readFormAnswer } from '../../src/channels/format.js';
import type { MessageInfo } from '../../src/chat/schemas.js';

const message = (changes: Partial<MessageInfo>): MessageInfo => ({
  id: crypto.randomUUID(),
  role: 'agent',
  text: 'It costs 30 taka.',
  outcome: 'answered',
  form: null,
  sources: [],
  voice: false,
  picture: false,
  createdAt: new Date().toISOString(),
  ...changes,
});

describe('formatReply', () => {
  it('writes the proof below the answer', () => {
    const sources = [
      { document: 'menu.pdf', page: 2, quote: 'Tea, 30 taka' },
      { document: 'menu.txt', page: null, quote: 'Tea' },
    ];
    expect(formatReply(message({ sources }), 4096)).toBe(
      'It costs 30 taka.\n\n“Tea, 30 taka”\nmenu.pdf, page 2\n\n“Tea”\nmenu.txt',
    );
  });

  it('stays below the limit of the channel', () => {
    expect(formatReply(message({ text: '🍵'.repeat(3000) }), 2000).length).toBeLessThan(2010);
  });
});

describe('readFormAnswer', () => {
  const order = { type: 'order', value: 'DT-1002' } as const;
  const emptyOrder = { type: 'order', value: null } as const;
  const ticket = { type: 'ticket', value: 'My cup is broken.' } as const;

  it.each([
    ['nadia@example.com', 'DT-1002', 'nadia@example.com'],
    ['It is nadia@example.com.', 'DT-1002', 'nadia@example.com'],
    ['DT-1001 01712 345678', 'DT-1001', '01712 345678'],
    ['dt 1001, +880 1712-345678', 'dt 1001', '+880 1712-345678'],
    ['০১৭১২৩৪৫৬৭৮', 'DT-1002', '01712345678'],
  ])('finds the order and the contact in: %s', (text, orderNumber, contact) => {
    expect(readFormAnswer(order, text, '')).toEqual({ type: 'order', orderNumber, contact });
  });

  it.each(['DT-1001', 'What does tea cost?', 'I ordered 3 cups for 1200 taka', 'me@home'])(
    'finds no contact in: %s',
    (text) => expect(readFormAnswer(order, text, '')).toBeNull(),
  );

  it('needs an order number', () => {
    expect(readFormAnswer(emptyOrder, 'nadia@example.com', '')).toBeNull();
  });

  it('uses the request that was shown, and adds what is new', () => {
    const contact = 'nadia@example.com';
    expect(readFormAnswer(ticket, `my email is ${contact}`, 'x')).toMatchObject({
      message: 'My cup is broken.',
      contact,
    });
    const more = 'Please call me only after six in the evening';
    expect(readFormAnswer(ticket, `${contact} ${more}`, 'x')).toMatchObject({
      message: `My cup is broken.\n${more}`,
    });
    expect(readFormAnswer({ type: 'ticket', value: null }, contact, 'A person!')).toMatchObject({
      message: 'A person!',
    });
  });
});
