/** The agent comes back by itself, because a person can forget to call it back. */
const PAUSE_MS = 24 * 60 * 60_000;

export const pauseEnd = () => new Date(Date.now() + PAUSE_MS);

export const isPaused = (conversation: { agentPausedUntil: Date | null } | null) =>
  !!conversation?.agentPausedUntil && conversation.agentPausedUntil.getTime() > Date.now();
