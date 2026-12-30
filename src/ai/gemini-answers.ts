import { z } from 'zod';
import type { AnswerModel, Turn } from './answers.js';
import { AiError } from './error.js';
import { askGemini } from './gemini-request.js';

/** Most replies need 1 to 5 seconds. After this, another model is the better choice. */
const TIMEOUT_MS = 12_000;
const MAX_OUTPUT_TOKENS = 4_096;

const replySchema = z.object({
  candidates: z
    .array(
      z.object({
        // Left out when a safety filter stops the answer. Unknown fields must be kept, because
        // Gemini wants its signatures back.
        content: z
          .looseObject({
            parts: z
              .array(
                z.looseObject({
                  functionCall: z
                    .looseObject({
                      id: z.string().optional(),
                      name: z.string(),
                      args: z.unknown().optional(),
                    })
                    .optional(),
                }),
              )
              .default([]),
          })
          .optional(),
      }),
    )
    .default([]),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().int().default(0),
      candidatesTokenCount: z.number().int().default(0),
      thoughtsTokenCount: z.number().int().default(0),
    })
    .prefault({}),
});

export function createGeminiAnswers(apiKey: string, name: string): AnswerModel {
  return {
    name,
    async ask({ rules, turns, tools, signal }) {
      const body = await askGemini({
        apiKey,
        model: name,
        method: 'generateContent',
        signal,
        timeoutMs: TIMEOUT_MS,
        body: {
          systemInstruction: { parts: [{ text: rules }] },
          contents: turns.map(toContent),
          tools: [{ functionDeclarations: tools }],
          toolConfig: { functionCallingConfig: { mode: 'ANY' } },
          generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS },
        },
      });
      const reply = replySchema.safeParse(body);
      if (!reply.success) throw new AiError('Gemini sent an unexpected answer', false);
      const { candidates, usageMetadata: usage } = reply.data;
      const content = candidates[0]?.content;
      return {
        calls: (content?.parts ?? []).flatMap(({ functionCall: call }) =>
          call ? [{ id: call.id, name: call.name, input: call.args ?? {} }] : [],
        ),
        native: content,
        inputTokens: usage.promptTokenCount,
        outputTokens: usage.candidatesTokenCount + usage.thoughtsTokenCount,
      };
    },
  };
}

function toContent(turn: Turn): unknown {
  switch (turn.role) {
    case 'customer':
      return { role: 'user', parts: [{ text: turn.text }] };
    case 'agent':
      return { role: 'model', parts: [{ text: turn.text }] };
    case 'calls':
      return turn.native;
    case 'results':
      return {
        role: 'user',
        parts: turn.results.map(({ call, result }) => ({
          functionResponse: { id: call.id, name: call.name, response: result },
        })),
      };
  }
}
