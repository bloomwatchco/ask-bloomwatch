// v11.01: a model remembers nothing between calls, so every turn sends the
// conversation again. Long chats cost more per turn, so old messages drop off.

export type ChatRole = "user" | "assistant";
export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export const MAX_HISTORY_MESSAGES = 20;
export const MAX_HISTORY_CHARS = 24_000; // about 6,000 tokens

/** Newest messages within both limits, starting on a user message. The latest one is always kept. */
export function trimHistory(messages: ChatMessage[], maxMessages = MAX_HISTORY_MESSAGES, maxChars = MAX_HISTORY_CHARS): ChatMessage[] {
  const kept: ChatMessage[] = [];
  let chars = 0;
  for (let i = messages.length - 1; i >= 0 && kept.length < maxMessages; i--) {
    chars += messages[i].content.length;
    if (kept.length > 0 && chars > maxChars) break;
    kept.unshift(messages[i]);
  }
  while (kept.length > 1 && kept[0].role !== "user") kept.shift();
  return kept;
}
