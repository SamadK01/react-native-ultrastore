/**
 * Context Window Eviction Manager for On-Device & Cloud LLM Sessions (v4.0)
 * Supports BOTH message-count limits AND real token budgets!
 */

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool' | string;
  content: string;
  /** Exact token count (if omitted, automatically estimated via estimateTokens) */
  tokens?: number;
}

export interface TrimContextOptions {
  /** Keep initial system prompt pinned at index 0. Default: true */
  preserveSystemPrompt?: boolean;
  /** Maximum number of messages to keep */
  maxMessages?: number;
  /** Maximum total token budget across retained messages */
  maxTokens?: number;
  /** Custom token counter (used when message.tokens is undefined) */
  tokenCounter?: (message: ChatMessage) => number;
}

/**
 * Fast approximate token estimator (~4 chars/token + message framing overhead).
 */
export function estimateTokens(text: string): number {
  if (!text) {
    return 0;
  }
  return Math.ceil(text.length / 4);
}

const getMessageTokens = (
  message: ChatMessage,
  counter?: (message: ChatMessage) => number
): number => {
  if (
    typeof message.tokens === 'number' &&
    Number.isFinite(message.tokens) &&
    message.tokens >= 0
  ) {
    return message.tokens;
  }
  if (counter) {
    return Math.max(0, counter(message));
  }
  return estimateTokens(message.content) + 4;
};

/**
 * Trims chat history to stay within a message count and/or token budget,
 * keeping the most recent turns while optionally preserving the leading system prompt.
 */
export function trimContextWindow(
  messages: ChatMessage[],
  maxCountOrOptions: number | TrimContextOptions,
  options: TrimContextOptions = {}
): ChatMessage[] {
  const resolvedOptions: TrimContextOptions =
    typeof maxCountOrOptions === 'number'
      ? { ...options, maxMessages: maxCountOrOptions }
      : maxCountOrOptions;

  const {
    preserveSystemPrompt = true,
    maxMessages,
    maxTokens,
    tokenCounter,
  } = resolvedOptions;

  if (messages.length === 0) {
    return [];
  }

  if (
    maxMessages !== undefined &&
    (!Number.isFinite(maxMessages) || maxMessages <= 0)
  ) {
    return [];
  }

  if (
    maxTokens !== undefined &&
    (!Number.isFinite(maxTokens) || maxTokens <= 0)
  ) {
    return [];
  }

  let systemPrompt: ChatMessage | undefined;
  let conversationStart = 0;

  if (preserveSystemPrompt && messages[0].role === 'system') {
    systemPrompt = messages[0];
    conversationStart = 1;
  }

  let remainingMessageBudget =
    maxMessages !== undefined
      ? Math.max(0, Math.floor(maxMessages) - (systemPrompt ? 1 : 0))
      : Infinity;

  let remainingTokenBudget =
    maxTokens !== undefined
      ? maxTokens -
        (systemPrompt ? getMessageTokens(systemPrompt, tokenCounter) : 0)
      : Infinity;

  // If even the system prompt alone exceeds maxTokens, return empty or just system if budget allows
  if (remainingTokenBudget < 0) {
    return [];
  }

  const keptReversed: ChatMessage[] = [];
  for (let i = messages.length - 1; i >= conversationStart; i -= 1) {
    if (keptReversed.length >= remainingMessageBudget) {
      break;
    }

    const msg = messages[i];
    if (remainingTokenBudget !== Infinity) {
      const cost = getMessageTokens(msg, tokenCounter);
      if (cost > remainingTokenBudget) {
        break;
      }
      remainingTokenBudget -= cost;
    }

    keptReversed.push(msg);
  }

  keptReversed.reverse();
  return systemPrompt ? [systemPrompt, ...keptReversed] : keptReversed;
}
