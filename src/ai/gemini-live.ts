import { z } from 'zod';
import { AiError } from './error.js';
import { askGemini } from './gemini-request.js';
import { LANGUAGE_CODES } from './gemini-transcribe.js';
import type { LiveSpeech } from './live-speech.js';

const MODEL = 'models/gemini-transcribe-live-1';
const SOCKET =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
/** The customer stands in front of the open microphone. */
const TIMEOUT_MS = 8_000;
/** A recording lasts one minute at most. After this, Google closes the session. */
const LASTS_MS = 2 * 60_000;
const MUST_START_MS = 60_000;

const tokenSchema = z.object({ name: z.string().min(1) });

/** The secret API key stays on the server. The browser gets a key for one session of this model. */
export function createGeminiLive(apiKey: string): LiveSpeech {
  return async (language, signal) => {
    const setup = {
      model: MODEL,
      generationConfig: { responseModalities: ['TEXT'] },
      inputAudioTranscription: { languageCodes: language ? [LANGUAGE_CODES[language]] : [] },
    };
    const inTime = (ms: number) => new Date(Date.now() + ms).toISOString();
    const body = await askGemini({
      apiKey,
      path: 'auth_tokens',
      signal,
      timeoutMs: TIMEOUT_MS,
      body: {
        uses: 1,
        expireTime: inTime(LASTS_MS),
        newSessionExpireTime: inTime(MUST_START_MS),
        // Without this, the key would open any model with any instruction.
        bidiGenerateContentSetup: setup,
      },
    });
    const token = tokenSchema.safeParse(body);
    if (!token.success) throw new AiError('Gemini sent an unexpected key', false);
    return { url: `${SOCKET}?access_token=${encodeURIComponent(token.data.name)}`, setup };
  };
}
