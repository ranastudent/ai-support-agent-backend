import { describe, expect, it } from 'vitest';
import { isSameContact, readContact } from '../../src/lib/contact.js';
import { describeOrder, toOrderNumber, writeOrderReply } from '../../src/orders/describe.js';

const order = {
  id: 'o1',
  tenantId: 't',
  number: 'DT-1002',
  customerName: 'Tanvir',
  email: 'tanvir@example.com',
  phone: '01000001002',
  status: 'shipped' as const,
  items: '2 x green tea',
  totalTaka: 900,
  address: null,
  deliveryTaka: null,
  expectedOn: new Date('2027-01-03'),
  createdAt: new Date(),
};

describe('isSameContact', () => {
  it.each([
    ['tanvir@example.com', true],
    [' Tanvir@Example.com ', true],
    ['01000001002', true],
    ['+880 1000-001002', true],
    ['০১০০০০০১০০২', true],
    ['01000001003', false],
    ['1002', false],
    ['0001002', false],
    ['%', false],
    ['tanvir', false],
  ])('%s: %s', (typed, expected) => {
    expect(isSameContact(typed, order.email, order.phone)).toBe(expected);
  });

  it('accepts only an email or a phone number', () => {
    expect(readContact('call me maybe')).toBeNull();
    expect(readContact('12345')).toBeNull();
    expect(readContact('a@b')).toBeNull();
  });
});

describe('orders', () => {
  it.each(['DT-1002', 'dt 1002', ' #dt-1002 '])('reads the number %s', (text) => {
    expect(toOrderNumber(text)).toBe('DT-1002');
  });

  it('describes an order in both languages, without the contact', () => {
    expect(writeOrderReply(order, 'en')).toBe(
      'Order DT-1002 is on the way. Items: 2 x green tea. Expected delivery: 3 January 2027.',
    );
    expect(writeOrderReply(order, 'bn')).toMatch(/অর্ডার DT-1002 পথে আছে.*জানুয়ারি/);
    expect(describeOrder(order)).not.toMatch(/example|Tanvir|01000/);
  });
});
