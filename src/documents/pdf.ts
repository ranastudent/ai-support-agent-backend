import { Worker } from 'node:worker_threads';
import type { Page } from './passages.js';
import type { PdfResult, PdfTask } from './pdf-worker.js';
import { MAX_PAGES, problem } from './problems.js';

const TIMEOUT_MS = 30_000;
const MAX_HEAP_MB = 192;
/** Unpacked data is not part of the heap, so the growth of the whole process is watched too. */
const MAX_GROWTH_BYTES = 280 * 1024 * 1024;
/** More than the passages can hold. Reading further would be wasted work. */
const MAX_CHARACTERS = 1_000_000;

const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
const WORKER = new URL(`./pdf-worker.${extension}`, import.meta.url);

let last: Promise<unknown> = Promise.resolve();

/** Reads the text page by page. One file at a time, because the server has little memory. */
export function readPdf(bytes: Uint8Array): Promise<Page[]> {
  const result = last.then(() => readInWorker(bytes));
  last = result.catch(() => undefined);
  return result;
}

/** A thread of its own, so that a bad file can neither block nor crash the API. */
function readInWorker(bytes: Uint8Array): Promise<Page[]> {
  return new Promise((resolve, reject) => {
    const task: PdfTask = { bytes, maxPages: MAX_PAGES, maxCharacters: MAX_CHARACTERS };
    const worker = new Worker(WORKER, {
      workerData: task,
      // The thread needs neither the secrets nor the settings of this process.
      env: {},
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: MAX_HEAP_MB },
    });

    const giveUp = () => finish(() => reject(problem('pdf_too_complex')));
    const timer = setTimeout(giveUp, TIMEOUT_MS);
    const memoryAtStart = process.memoryUsage.rss();
    const memoryCheck = setInterval(() => {
      if (process.memoryUsage.rss() - memoryAtStart > MAX_GROWTH_BYTES) giveUp();
    }, 50);

    function finish(settle: () => void) {
      clearInterval(memoryCheck);
      clearTimeout(timer);
      // Wait for the thread to end, so that its memory is free before the next file.
      void worker.terminate().finally(settle);
    }

    worker.once('message', (result: PdfResult) =>
      finish(() => {
        if ('problem' in result) reject(problem(result.problem));
        else resolve(result.pages.map((text, i) => ({ page: i + 1, text })));
      }),
    );
    worker.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ERR_WORKER_OUT_OF_MEMORY') giveUp();
      else finish(() => reject(error));
    });
  });
}
