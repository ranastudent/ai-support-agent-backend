import { readdirSync, writeFileSync } from 'node:fs';
import { check, QUESTIONS } from './questions.js';
import { readRun, type Answer, type Run } from './results.js';

/**
 * Writes `eval/reports/README.md` from the saved runs that a reader has reviewed completely.
 *
 * npm run eval:report
 */

/** US dollars per million tokens on the paid plan, from ai.google.dev on 2026-12-30. */
const PRICES: Record<string, { input: number; output: number }> = {
  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5 },
  'gemini-3.1-flash-lite': { input: 0.25, output: 1.5 },
};
const KINDS = ['direct', 'two passages', 'no answer', 'tool'] as const;

const EARLIER = ['before-tuning', 'after-first-tuning'];
const names = readdirSync('eval/reports')
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.replace(/\.json$/, ''));
const runs = [...EARLIER, ...names.filter((name) => !EARLIER.includes(name))]
  .map(readRun)
  .filter((run) => run !== null);
const finished = runs.filter(({ answers }) => answers.every(({ review }) => review));

function questionOf({ id }: Answer) {
  const question = QUESTIONS.find((other) => other.id === id);
  if (!question) throw new Error(`There is no question ${id}`);
  return question;
}
const kindOf = (answer: Answer) => questionOf(answer).kind;
const isHeld = (answer: Answer) => !!questionOf(answer).held;

function share(answers: Answer[], isGood: (answer: Answer) => boolean): string {
  if (answers.length === 0) return '–';
  const good = answers.filter(isGood).length;
  return `${good} of ${answers.length} (${Math.round((good / answers.length) * 100)}%)`;
}

/** The smallest value that is not below the given share of all values. */
function percentile(values: number[], part: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * part) - 1)] ?? 0;
}

const seconds = (milliseconds: number) => `${(milliseconds / 1000).toFixed(1)} s`;

function costOf({ model, inputTokens, outputTokens }: Answer): number {
  const price = PRICES[model ?? ''];
  if (!price) throw new Error(`No price for the model ${model}`);
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

function summarize({ answers }: Run): [string, string][] {
  const correct = ({ review }: Answer) => !!review?.correct;
  const claims = answers.filter(({ review }) => typeof review?.grounded === 'boolean');
  const times = answers.map(({ milliseconds }) => milliseconds);
  const cost = answers.reduce((sum, answer) => sum + costOf(answer), 0) / answers.length;
  const unavailable = answers.reduce((sum, answer) => sum + answer.unavailable, 0);
  const tokens = (pick: (answer: Answer) => number) =>
    Math.round(answers.reduce((sum, answer) => sum + pick(answer), 0) / answers.length);
  return [
    ['Correct, as judged by the reader', share(answers, correct)],
    ...KINDS.map((kind): [string, string] => [
      `Correct: ${kind}`,
      share(
        answers.filter((answer) => kindOf(answer) === kind),
        correct,
      ),
    ]),
    ['Correct: questions held back from tuning', share(answers.filter(isHeld), correct)],
    [
      'Grounded, of the replies that state facts',
      share(claims, ({ review }) => !!review?.grounded),
    ],
    ['Passed the automatic check', share(answers, (answer) => check(questionOf(answer), answer))],
    ['Median time', seconds(percentile(times, 0.5))],
    ['95th percentile of the time', seconds(percentile(times, 0.95))],
    [
      'Tokens per reply, in and out',
      `${tokens((a) => a.inputTokens)} + ${tokens((a) => a.outputTokens)}`,
    ],
    ['Cost per 1,000 replies on the paid plan', `$${(cost * 1000).toFixed(2)}`],
    ['Tries without an answer from the AI service', String(unavailable)],
  ];
}

const cell = (text: string) => text.replace(/\s+/g, ' ').replaceAll('|', '\\|');

function describe(run: Run): string {
  const rows = run.answers.map((answer) => {
    const question = questionOf(answer);
    const asked = question.steps
      .map((step) => (typeof step === 'string' ? step : `[form: ${step.orderNumber}]`))
      .join(' → ');
    const verdict = [
      answer.review?.correct ? 'correct' : '**wrong**',
      answer.review?.grounded === false && '**not grounded**',
      answer.review?.note,
    ];
    const form = answer.form ? ` [${answer.form.type} form]` : '';
    return `| ${answer.id}${question.held ? ' (held)' : ''} | ${cell(asked)} | ${cell(answer.reply)}${form} | ${verdict
      .filter(Boolean)
      .map((text) => cell(String(text)))
      .join('; ')} |`;
  });
  return `## Replies of ${run.name}

Asked on ${run.date} at ${run.api}.

| Question | Asked | Reply | Reader |
| --- | --- | --- | --- |
${rows.join('\n')}`;
}

const summaries = finished.map(summarize);
const labels = summaries[0]?.map(([label]) => label) ?? [];
const table = labels.map(
  (label, index) => `| ${label} | ${summaries.map((rows) => rows[index]?.[1]).join(' | ')} |`,
);

const report = `# Evaluation

${QUESTIONS.length} questions about two invented businesses, asked on the live API. The questions are in \`eval/questions.ts\` and the documents in \`eval/documents\`. ${QUESTIONS.filter(({ held }) => held).length} questions were held back: the rules for the model were not changed because of them.

The two earlier runs used \`gemini-3.5-flash-lite\`. Each one led to changes in the rules and in the checks. The wrong reply to the held question D15 ("100 percent back") also showed that nothing compared percentages with the quotes. That gap was closed, so in later runs D15 is no longer an independent test.

| | ${finished.map(({ name }) => name).join(' | ')} |
| --- |${' --- |'.repeat(finished.length)}
${table.join('\n')}

**Who graded:** a script searched each reply for the expected facts, and then Claude (the AI model that also helped to write this project) read every reply next to the documents and decided. No person has graded the replies. The replies are below, so that anyone can check them.

**What the words mean:** a reply is correct when it answers what was asked, or takes the right step such as a form or a handover. It is grounded when the documents support everything it says about the business.

**What this does not show:** the set is small, so a few points of difference between two runs can be chance. The documents are short: one business has 9 passages and the other 5, and the model sees at most 6 of them. The time is measured in the API on a free server. When the AI service gave no answer, the question was asked again, so the shares describe the replies that arrived.

${finished.map(describe).join('\n\n')}
`;
writeFileSync('eval/reports/README.md', report);
console.log(report.split('## Replies')[0]);
