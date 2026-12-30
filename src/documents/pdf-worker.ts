import { parentPort, workerData } from 'node:worker_threads';
import { extractText, getDocumentProxy } from 'unpdf';

// Runs in its own thread, see pdf.ts. During development Node runs this file as it is, so it
// must not import other files of this project.

export type PdfTask = { bytes: Uint8Array; maxPages: number; maxCharacters: number };
export type PdfResult =
  { pages: string[] } | { problem: 'pdf_password' | 'pdf_damaged' | 'pdf_too_many_pages' };

async function read({ bytes, maxPages, maxCharacters }: PdfTask): Promise<PdfResult> {
  try {
    // Verbosity 0: warnings would go to the log and can quote the file.
    const pdf = await getDocumentProxy(bytes, { verbosity: 0 });
    if (pdf.numPages > maxPages) return { problem: 'pdf_too_many_pages' };

    const pages: string[] = [];
    let characters = 0;
    for (let number = 1; number <= pdf.numPages && characters <= maxCharacters; number++) {
      const { text } = await extractText(pdf, { pages: [number] });
      pages.push(text[0] ?? '');
      characters += text[0]?.length ?? 0;
      (await pdf.getPage(number)).cleanup();
    }
    return { pages };
  } catch (error) {
    const password = error instanceof Error && error.name === 'PasswordException';
    return { problem: password ? 'pdf_password' : 'pdf_damaged' };
  }
}

parentPort?.postMessage(await read(workerData as PdfTask));
