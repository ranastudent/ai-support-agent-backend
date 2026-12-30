import express, { type Request, type Response } from 'express';

/** Reads a body as it is. A larger one is refused before it is in memory. */
export function createByteReader(maxBytes: number, tooLarge: () => Error) {
  const parse = express.raw({ type: () => true, limit: maxBytes });
  return (req: Request, res: Response) =>
    new Promise<Buffer>((resolve, reject) => {
      parse(req, res, (error?: Error & { status?: number }) => {
        const body: unknown = req.body;
        if (error?.status === 413) reject(tooLarge());
        else if (error) reject(error);
        // A request without a body has no Buffer.
        else resolve(Buffer.isBuffer(body) ? body : Buffer.alloc(0));
      });
    });
}
