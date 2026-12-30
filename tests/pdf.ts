import { deflateSync } from 'node:zlib';

type Options = {
  /** Asks for a password that nobody knows. */
  locked?: boolean;
  /** Extra drawing commands for each page, for example to make a file big. */
  extra?: (page: number) => Buffer;
};

/** Writes a small PDF with one page per text. Only for plain English text. */
export function createPdf(texts: string[], { locked = false, extra }: Options = {}): Buffer {
  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let size = 0;
  const write = (...parts: (string | Buffer)[]) => {
    for (const part of parts) {
      const bytes = typeof part === 'string' ? Buffer.from(part) : part;
      chunks.push(bytes);
      size += bytes.length;
    }
  };
  const object = (...parts: (string | Buffer)[]) => {
    offsets.push(size);
    write(`${offsets.length} 0 obj\n`, ...parts, '\nendobj\n');
  };

  write('%PDF-1.4\n');
  // Objects 1 to 3 are fixed, then each page has two: the page and its content.
  const kids = texts.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object(`<< /Type /Pages /Kids [${kids}] /Count ${texts.length} >>`);
  object('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  texts.forEach((text, i) => {
    object(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ',
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
    );
    const lines = text.split('\n').map((line) => `(${line.replace(/[()\\]/g, '\\$&')}) Tj T*`);
    const drawing = Buffer.from(`BT /F1 12 Tf 14 TL 50 740 Td ${lines.join(' ')} ET\n`);
    const content = deflateSync(Buffer.concat([drawing, extra?.(i) ?? Buffer.alloc(0)]));
    object(
      `<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`,
      content,
      '\nendstream',
    );
  });

  let trailer = `/Size ${offsets.length + 1} /Root 1 0 R`;
  if (locked) {
    const key = `<${'ab'.repeat(32)}>`;
    trailer += ` /Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O ${key} /U ${key} >>`;
    trailer += ' /ID [<00> <00>]';
  }
  const start = size;
  const rows = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`);
  write(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`, ...rows);
  write(`trailer\n<< ${trailer} >>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.concat(chunks);
}
