import type { Response } from 'express';
import type { Recording } from '../ai/transcribe.js';
import { readUuid } from '../http/errors.js';
import { chatProblem } from './problems.js';

export function sendRecording(res: Response, { bytes, mimeType }: Recording): void {
  res.type(mimeType).send(bytes);
}

export function readMessageId(value: unknown): string {
  const id = readUuid(value);
  if (!id) throw chatProblem('conversation_not_found');
  return id;
}
