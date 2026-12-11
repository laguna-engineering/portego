/** The quick row, in this order. No check mark: it would read as "Mark as solved". */
export const QUICK_REACTIONS = ["👍", "🙏", "🤔", "⚠️", "🎉", "👀"] as const;

const FREQUENT_KEY = "portego.frequent-reactions";
const FREQUENT_LIMIT = 24;

/** The emoji this reader reacted with most recently, newest first. */
export function readFrequent(): string[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(FREQUENT_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((emoji) => typeof emoji === "string") : [];
  } catch {
    return [];
  }
}

export function rememberReaction(emoji: string) {
  const frequent = [emoji, ...readFrequent().filter((other) => other !== emoji)];
  try {
    window.localStorage.setItem(FREQUENT_KEY, JSON.stringify(frequent.slice(0, FREQUENT_LIMIT)));
  } catch {
    // Storage can be blocked. Reacting still works.
  }
}
