import ordered from "unicode-emoji-json/data-ordered-emoji.json";

const EMOJI = new Set<string>(ordered);

/** True for one emoji from the list the web app's picker offers. */
export function isReactionEmoji(value: string): boolean {
  return EMOJI.has(value);
}
