import type { Message, MessageSource } from '../generated/prisma/client.js';
import type { MessageInfo } from './schemas.js';

export const withSources = { sources: { orderBy: { position: 'asc' } } } as const;

export function toMessage(message: Message & { sources: MessageSource[] }): MessageInfo {
  const { id, role, content, outcome, form, formValue, sources, createdAt } = message;
  return {
    id,
    role,
    text: content,
    outcome,
    form: form && { type: form, value: formValue },
    sources: sources.map(({ documentName, page, quotedText }) => ({
      document: documentName,
      page,
      quote: quotedText,
    })),
    createdAt: createdAt.toISOString(),
  };
}
