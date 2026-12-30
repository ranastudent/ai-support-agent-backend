import { readdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ConversationDetail, ConversationList } from '../src/chat/schemas.js';
import { createClient, readApiAddress } from './client.js';
import { BUSINESSES, check, QUESTIONS, type Business, type Question } from './questions.js';
import { readRun, saveRun, type Answer, type Run } from './results.js';

/**
 * Asks the questions on a running API and saves the replies in `eval/reports/<name>.json`.
 * Questions that are already in the file are skipped, so a stopped run can go on.
 *
 * npm run eval -- <api> <name> [--tuning]
 */
const MAX_TRIES = 6;
const WAIT_MS = 60_000;

const api = readApiAddress();
const name = process.argv[3];
if (!name || !/^[\w.-]+$/.test(name)) throw new Error('Give the run a name, such as "first"');
/** Leaves out the questions that are held back. */
const tuning = process.argv.includes('--tuning');

const client = createClient(api);
const run: Run = readRun(name) ?? {
  name,
  api,
  date: new Date().toISOString().slice(0, 10),
  answers: [],
};

for (const business of Object.keys(BUSINESSES) as Business[]) {
  const questions = QUESTIONS.filter(
    (question) =>
      question.business === business &&
      !(tuning && question.held) &&
      !run.answers.some(({ id }) => id === question.id),
  );
  if (questions.length === 0) continue;

  const token = await client.logIn(BUSINESSES[business].name);
  if (BUSINESSES[business].hasOrders) {
    await client.call('/orders/demo', { token, method: 'POST' });
  }
  const folder = `eval/documents/${business}`;
  await client.prepareDocuments(
    token,
    readdirSync(folder).map((file) => `${folder}/${file}`),
  );
  for (const question of questions) {
    const answer = await ask(token, question);
    run.answers.push(answer);
    saveRun(run);
    console.log(`${answer.passed ? 'ok   ' : 'CHECK'} ${question.id} ${answer.reply}`);
  }
}
const passed = run.answers.filter((answer) => answer.passed).length;
console.log(`${passed} of ${run.answers.length} passed the automatic check`);

async function ask(token: string, question: Question): Promise<Answer> {
  const startChat = await client.createChats(token);
  for (let unavailable = 0; ; unavailable++) {
    const chat = await startChat();
    for (const step of question.steps) {
      if (typeof step === 'string') await chat.say(step);
      else await chat.checkOrder(step.orderNumber, step.contact);
    }
    // The owner's view also has the model, the time and the tokens.
    const { conversations } = await client.call<ConversationList>('/conversations', { token });
    const { messages } = await client.call<ConversationDetail>(
      `/conversations/${conversations[0]?.id}`,
      { token },
    );
    const reasons = messages.map(({ handoverReason }) => handoverReason);
    if (reasons.includes('daily_limit')) throw new Error('No answers are left for today');
    const reply = messages.at(-1);
    if (!reply) throw new Error('The chat is empty');
    if (reasons.includes('ai_unavailable') && unavailable < MAX_TRIES - 1) {
      console.log(`  ${question.id}: the AI service gave no answer, trying again`);
      await sleep(WAIT_MS);
      continue;
    }
    return {
      id: question.id,
      reply: reply.text,
      outcome: reply.outcome,
      handoverReason: reply.handoverReason,
      form: reply.form,
      sources: reply.sources.map(({ document, quote }) => ({ document, quote })),
      model: reply.model,
      milliseconds: reply.latencyMs ?? 0,
      inputTokens: reply.inputTokens ?? 0,
      outputTokens: reply.outputTokens ?? 0,
      unavailable,
      passed: check(question.expected, reply, reply.handoverReason),
      review: null,
    };
  }
}
