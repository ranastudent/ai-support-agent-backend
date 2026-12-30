import type { OrderStatus } from '../generated/prisma/client.js';
import { addDays, today } from '../lib/dates.js';

type DemoOrder = {
  number: string;
  customerName: string;
  email: string;
  phone: string;
  status: OrderStatus;
  items: string;
  totalTaka: number;
  expectedOn: Date | null;
};

/** Invented customers. No phone network in Bangladesh uses numbers that begin with 010. */
export function createDemoOrders(): DemoOrder[] {
  const now = today();
  return [
    {
      number: 'DT-1001',
      customerName: 'Nadia (demo)',
      email: 'nadia@example.com',
      phone: '01000001001',
      status: 'delivered',
      items: '1 x tea set',
      totalTaka: 1850,
      expectedOn: null,
    },
    {
      number: 'DT-1002',
      customerName: 'Tanvir (demo)',
      email: 'tanvir@example.com',
      phone: '01000001002',
      status: 'shipped',
      items: '2 x green tea 100g, 1 x honey 250g',
      totalTaka: 1240,
      expectedOn: addDays(now, 2),
    },
    {
      number: 'DT-1003',
      customerName: 'Farida (demo)',
      email: 'farida@example.com',
      phone: '01000001003',
      status: 'processing',
      items: '3 x masala tea 100g',
      totalTaka: 900,
      expectedOn: addDays(now, 5),
    },
    {
      number: 'DT-1004',
      customerName: 'Imran (demo)',
      email: 'imran@example.com',
      phone: '01000001004',
      status: 'cancelled',
      items: '1 x clay cup set',
      totalTaka: 650,
      expectedOn: null,
    },
  ];
}
