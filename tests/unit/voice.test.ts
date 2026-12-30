import { describe, expect, it } from 'vitest';
import { AiError } from '../../src/ai/error.js';
import type { Transcriber } from '../../src/ai/transcribe.js';
import { createListen, readAudioType } from '../../src/chat/voice.js';
import { createLogger } from '../../src/lib/logger.js';

const logger = createLogger({ level: 'silent' });
const ogg = Buffer.from('OggS........sound');
const says = (text: string): Transcriber => ({
  name: 'works',
  transcribe: () => Promise.resolve(text),
});
const fails: Transcriber = {
  name: 'busy',
  transcribe: () => Promise.reject(new AiError('limit', true)),
};

describe('readAudioType', () => {
  it.each([
    ['1a45dfa300000000000000000000', 'audio/webm'],
    [Buffer.from('....ftypM4A ....').toString('hex'), 'audio/mp4'],
    [ogg.toString('hex'), 'audio/ogg'],
    [Buffer.from('RIFF....WAVE').toString('hex'), 'audio/wav'],
    [Buffer.from('<script>alert(1)</script>').toString('hex'), null],
    ['1a45dfa3', null],
  ])('reads %s as %s', (hex, type) => {
    expect(readAudioType(Buffer.from(hex, 'hex'))).toBe(type);
  });
});

describe('createListen', () => {
  it('asks the next model when one fails', async () => {
    const heard = await createListen([fails, says(' Hello\0 ')], logger)(ogg);
    expect(heard).toEqual({ text: 'Hello', mimeType: 'audio/ogg', bytes: ogg });
  });

  it('keeps no more text than a typed message may have', async () => {
    const { text } = await createListen([says('ক'.repeat(1200))], logger)(ogg);
    expect(text).toHaveLength(1000);
  });

  it('does not ask another model when nothing was said', async () => {
    const listen = createListen([says(''), says('Invented')], logger);
    await expect(listen(ogg)).rejects.toMatchObject({ code: 'voice_unclear' });
  });
});
