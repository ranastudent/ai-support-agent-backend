/** What the agent may do, described for the model. `parameters` is a JSON schema. */
export type Tool = { name: string; description: string; parameters: Record<string, unknown> };

export type ToolCall = { id?: string; name: string; input: unknown };

export type Turn =
  | { role: 'customer'; text: string }
  | { role: 'agent'; text: string }
  /** `native` is the provider's own form of the turn. It must go back unchanged. */
  | { role: 'calls'; calls: ToolCall[]; native: unknown }
  | { role: 'results'; results: { call: ToolCall; result: Record<string, unknown> }[] };

export type ModelRequest = { rules: string; turns: Turn[]; tools: Tool[]; signal: AbortSignal };

export type ModelReply = {
  /** Empty when the model refused or wrote plain text instead. */
  calls: ToolCall[];
  native: unknown;
  inputTokens: number;
  outputTokens: number;
};

/** A model that answers only by calling one of the tools. Throws an `AiError`. */
export type AnswerModel = {
  name: string;
  ask: (request: ModelRequest) => Promise<ModelReply>;
};
