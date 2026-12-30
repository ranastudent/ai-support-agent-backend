import type { Recording } from '../ai/transcribe.js';
import type { Database } from '../db/client.js';
import type { TenantTransaction } from '../db/tenant.js';
import { chatProblem } from './problems.js';

/** The conversation must match too, so a customer hears only their own recordings. */
export async function readVoice(
  tx: TenantTransaction,
  conversationId: string,
  messageId: string,
): Promise<Recording> {
  const voice = await tx.voiceRecording.findFirst({
    where: { messageId, message: { conversationId } },
  });
  if (!voice) throw chatProblem('voice_not_found');
  return { bytes: Buffer.from(voice.audio), mimeType: voice.mimeType };
}

/** Removes the recordings of all businesses that are older than 30 days. Their text stays. */
export async function deleteOldVoice(db: Pick<Database, '$executeRaw'>): Promise<void> {
  await db.$executeRaw`SELECT delete_old_voice()`;
}
