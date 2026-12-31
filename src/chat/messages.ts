import type { Message, MessageSource } from '../generated/prisma/client.js';
import type { MessageInfo } from './schemas.js';

/** Recordings and pictures are large, so their bytes are read only when someone opens them. */
export const withDetails = {
  sources: { orderBy: { position: 'asc' } },
  voice: { select: { messageId: true } },
  picture: { select: { messageId: true } },
} as const;

type MessageDetails = Message & {
  sources: MessageSource[];
  voice: { messageId: string } | null;
  picture: { messageId: string } | null;
};

export function toMessage(message: MessageDetails): MessageInfo {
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
    voice: message.voice !== null,
    picture: message.picture !== null,
    createdAt: createdAt.toISOString(),
  };
}
