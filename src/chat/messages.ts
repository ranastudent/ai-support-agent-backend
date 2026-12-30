import type { Message, MessageSource } from '../generated/prisma/client.js';
import type { MessageInfo } from './schemas.js';

/** The bytes of a recording are large, so they are read only when someone plays it. */
export const withDetails = {
  sources: { orderBy: { position: 'asc' } },
  voice: { select: { messageId: true } },
} as const;

type MessageDetails = Message & { sources: MessageSource[]; voice: { messageId: string } | null };

export function toMessage(message: MessageDetails): MessageInfo {
  const { id, role, content, outcome, form, formValue, sources, voice, createdAt } = message;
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
    voice: voice !== null,
    createdAt: createdAt.toISOString(),
  };
}
