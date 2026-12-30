import { readdirSync } from 'node:fs';
import type { ChangeWidget, WidgetSettings } from '../src/widget/schemas.js';
import { createClient, readApiAddress } from './client.js';
import { BUSINESSES } from './questions.js';

/**
 * Creates or updates the business behind the demo shop of the website.
 *
 * npm run demo -- <api> <website>
 */
const FOLDER = 'eval/documents/tea';

const client = createClient(readApiAddress());
const website = process.argv[3];
if (!website) throw new Error('Give the address of the website that shows the chat');

const token = await client.logIn(BUSINESSES.tea.name, 'demo');
await client.call('/orders/demo', { token, method: 'POST' });
await client.prepareDocuments(
  token,
  readdirSync(FOLDER).map((file) => `${FOLDER}/${file}`),
);
const look: ChangeWidget = {
  title: 'Ask Meghla',
  welcomeMessage:
    'Hello! Ask me about our teas, delivery, returns or your order. বাংলাতেও লিখতে পারেন।',
  color: '#8c2f12',
  // Others cannot use up the answers of the demo on their own websites.
  allowedOrigins: [website],
};
const { publicKey } = await client.call<WidgetSettings>('/widget-settings', {
  token,
  method: 'PUT',
  json: look,
});
console.log(`The demo shop is ready. Its public key is ${publicKey}`);
