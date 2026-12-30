export type Recording = { bytes: Buffer; mimeType: string };

/** Writes down what someone says. Empty when there are no words. Throws an `AiError`. */
export type Transcriber = {
  name: string;
  transcribe: (recording: Recording, signal: AbortSignal) => Promise<string>;
};
