import { type RefObject, useEffect } from "react";
import type { CommentAnchor, Entry } from "./api.ts";
import { type Route, readRoute } from "./router.ts";

/**
 * The parent's side of the conversation with a preview. The document in the
 * frame is untrusted, so everything that arrives is checked for shape and cut
 * to size before anything reads it, and nothing sent to it carries a secret.
 */

/** Where a comment's passage is in the document, in fractions of its height. */
export type CommentMark = { id: string; top: number; height: number };

/** Where a selection sits on screen, relative to the frame's box. */
export type SelectionRect = { top: number; left: number; right: number; bottom: number };

export type BridgeMessage =
  | { type: "ready" }
  | { type: "selection"; anchor: CommentAnchor | null; rect: SelectionRect | null }
  | { type: "focus"; id: string }
  /** `newTab` is true when the reader asked for a new tab or window, e.g. with a modifier key. */
  | { type: "open"; url: string; newTab: boolean }
  | { type: "hash"; hash: string }
  | { type: "set"; key: string; value: unknown }
  | { type: "clear"; key: string }
  /** A code block's text, from its copy button. */
  | { type: "copy"; text: string }
  /** `more` is true when the frame stopped counting at its limit. */
  | { type: "found"; count: number; index: number; more: boolean }
  /** `top` and `height` are the part of the document on screen, in fractions of its height. */
  | { type: "layout"; marks: CommentMark[]; top: number; height: number };

export type BridgeCommand =
  | { type: "mode"; enabled: boolean }
  /** A solved thread's passage is painted muted. */
  | { type: "highlights"; anchors: (CommentAnchor & { id: string; solved?: boolean })[] }
  | { type: "reveal"; id: string }
  | { type: "comments"; comments: PageComment[] }
  /**
   * `viewerId` is the reader's `authorId`, or null for a guest who has not given a name.
   * `readOnly` is set on a public link that takes no entries.
   * `varda` is null unless the artifact's changes can reach Varda.
   * `prAuthorId` is the user who opened the pull request the artifact reviews.
   */
  | {
      type: "entries";
      entries: PageEntry[];
      viewerId: string | null;
      readOnly?: boolean;
      varda: { account: string; connected: boolean } | null;
      prAuthorId: string | null;
    }
  /** Marks every match of `query` and makes match `index` current. An empty query clears. */
  | { type: "find"; query: string; index: number }
  /** Puts a copy button on each code block. Sent only to a version uploaded as Markdown. */
  | { type: "code-copy" }
  /** Whether the last copy reached the clipboard. */
  | { type: "copied"; ok: boolean };

/**
 * A comment as the artifact sees it. The author's email is left out: the page
 * is untrusted and has no use for it.
 */
export type PageComment = {
  id: string;
  body: string;
  author: string;
  createdAt: string;
  anchor: CommentAnchor | null;
  parentId: string | null;
  versionNumber: number;
};

/**
 * An entry as the artifact sees it. The author's email stays out: the page is
 * untrusted and has no use for it. The id tells apart two people with one name.
 */
export type PageEntry = {
  key: string;
  value: unknown;
  authorId: string;
  author: string;
  updatedAt: string;
};

/** A guest's name is whatever they typed, so the page sees it marked as a guest's. */
export function toPageEntry(entry: Entry): PageEntry {
  return {
    key: entry.key,
    value: entry.value,
    authorId: entry.author.id,
    author: entry.author.guest ? `${entry.author.name} (guest)` : entry.author.name,
    updatedAt: entry.updatedAt,
  };
}

const QUOTE_LIMIT = 500;
const CONTEXT_LIMIT = 100;
const ID_LIMIT = 100;
const URL_LIMIT = 2048;
const HASH_LIMIT = 256;
const KEY_LIMIT = 200;
/** The frame stops counting here. */
const FOUND_LIMIT = 1000;
/** The server's limit on a value's JSON text. */
const VALUE_LIMIT = 4000;
/** In characters. Longer than any code block a reader copies by hand. */
const COPY_LIMIT = 200_000;
const MARK_LIMIT = 1000;

function text(value: unknown, limit: number): string | null {
  return typeof value === "string" ? value.slice(0, limit) : null;
}

function fraction(value: unknown): number | null {
  return typeof value === "number" && value >= 0 && value <= 1 ? value : null;
}

/** A layout with any mark out of shape is refused whole. */
function readLayout(message: Record<string, unknown>): BridgeMessage | null {
  const top = fraction(message.top);
  const height = fraction(message.height);
  const raw = message.marks;
  if (top === null || height === null || !Array.isArray(raw) || raw.length > MARK_LIMIT) {
    return null;
  }
  const marks: CommentMark[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) return null;
    const mark = item as Record<string, unknown>;
    const id = typeof mark.id === "string" && mark.id.length <= ID_LIMIT ? mark.id : null;
    const markTop = fraction(mark.top);
    const markHeight = fraction(mark.height);
    if (!id || markTop === null || markHeight === null) return null;
    marks.push({ id, top: markTop, height: markHeight });
  }
  return { type: "layout", marks, top, height };
}

function readRect(value: unknown): SelectionRect | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  const side = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) ? value : null;
  const top = side(raw.top);
  const left = side(raw.left);
  const right = side(raw.right);
  const bottom = side(raw.bottom);
  if (top === null || left === null || right === null || bottom === null) return null;
  return { top, left, right, bottom };
}

/**
 * An absolute http(s) URL, or null. A long one is refused rather than cut,
 * because a cut URL leads somewhere else.
 */
function readUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > URL_LIMIT) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
}

/**
 * A value that survives JSON, so the server stores what the page sent. A long
 * key or value is refused whole, never cut to fit.
 */
function readValue(value: unknown): { value: unknown } | null {
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    return null;
  }
  if (json === undefined || new TextEncoder().encode(json).byteLength > VALUE_LIMIT) return null;
  return { value: JSON.parse(json) };
}

function readKey(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= KEY_LIMIT ? value : null;
}

/** Reads one message from a preview. Anything unexpected is null. */
export function readBridgeMessage(data: unknown): BridgeMessage | null {
  if (typeof data !== "object" || data === null) return null;
  const message = data as Record<string, unknown>;
  if (message.portego !== 1) return null;
  if (message.type === "ready") return { type: "ready" };
  if (message.type === "focus") {
    const id = text(message.id, ID_LIMIT);
    return id ? { type: "focus", id } : null;
  }
  if (message.type === "open") {
    const url = readUrl(message.url);
    return url ? { type: "open", url, newTab: message.newTab === true } : null;
  }
  if (message.type === "hash") {
    // Refused when long rather than cut, like a URL. Empty means no fragment.
    const hash = message.hash;
    if (typeof hash !== "string" || hash.length > HASH_LIMIT) return null;
    return hash === "" || hash.startsWith("#") ? { type: "hash", hash } : null;
  }
  if (message.type === "set") {
    const key = readKey(message.key);
    const read = readValue(message.value);
    return key && read ? { type: "set", key, value: read.value } : null;
  }
  if (message.type === "found") {
    const { count, index } = message;
    const valid = (value: unknown): value is number =>
      Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= FOUND_LIMIT;
    if (!valid(count) || !valid(index) || (count > 0 && index >= count)) return null;
    return { type: "found", count, index, more: message.more === true };
  }
  if (message.type === "clear") {
    const key = readKey(message.key);
    return key ? { type: "clear", key } : null;
  }
  if (message.type === "copy") {
    // Refused when long rather than cut: a cut copy pastes the wrong text.
    const text = message.text;
    return typeof text === "string" && text.length <= COPY_LIMIT ? { type: "copy", text } : null;
  }
  if (message.type === "layout") return readLayout(message);
  if (message.type === "selection") {
    if (message.anchor === null) return { type: "selection", anchor: null, rect: null };
    if (typeof message.anchor !== "object" || message.anchor === null) return null;
    const raw = message.anchor as Record<string, unknown>;
    const quote = text(raw.quote, QUOTE_LIMIT);
    const prefix = text(raw.prefix, CONTEXT_LIMIT);
    const suffix = text(raw.suffix, CONTEXT_LIMIT);
    if (quote === null || quote.trim() === "" || prefix === null || suffix === null) return null;
    return { type: "selection", anchor: { quote, prefix, suffix }, rect: readRect(message.rect) };
  }
  return null;
}

/** Sends a command to the preview. A frame that is not there yet is skipped. */
export function sendToPreview(frame: HTMLIFrameElement | null, command: BridgeCommand): void {
  // The frame's origin is opaque and cannot be named, so the target is "*".
  // Nothing sent this way is secret: a mode flag, quotes the reader already
  // sees, the comments and entries with author names, and a find query the
  // reader typed to search this document.
  frame?.contentWindow?.postMessage({ portego: 1, ...command }, "*");
}

/**
 * Opens a link from the preview in a new tab, with no handle on this one and
 * no referrer. A click inside the frame also activates this page, so a
 * document that asks without a click gets nothing, even where the browser's
 * popup blocker is off.
 */
export function openFromPreview(url: string): void {
  if (navigator.userActivation && !navigator.userActivation.isActive) return;
  window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * The pages of the application a link in a preview may open in this tab:
 * pages to read. The sign-in, consent, and approval pages act on a query the
 * link's author wrote, so a link to one still opens in a new tab.
 */
const IN_PLACE: ReadonlySet<Route["name"]> = new Set([
  "gallery",
  "artifact",
  "shared",
  "member",
  "profile",
  "trash",
]);

/**
 * The path to show in this tab for a link from the preview, or null when the
 * link leads away from the application or to a page it does not open in place.
 */
export function pathInApplication(url: string): string | null {
  const target = new URL(url);
  if (target.origin !== window.location.origin) return null;
  if (!IN_PLACE.has(readRoute(target).name)) return null;
  return `${target.pathname}${target.search}${target.hash}`;
}

/**
 * Follows a link from the preview. A link to the application, such as another
 * artifact or another version of this one, opens in this tab, unless the
 * reader asked for a new one. Any other link opens in a new tab. The frame
 * cannot navigate this page itself: this page decides, and only during a click.
 */
export function followFromPreview(
  message: Extract<BridgeMessage, { type: "open" }>,
  navigate: (path: string) => void,
): void {
  const path = message.newTab ? null : pathInApplication(message.url);
  if (path === null) {
    openFromPreview(message.url);
    return;
  }
  if (navigator.userActivation && !navigator.userActivation.isActive) return;
  navigate(path);
}

/**
 * Copies a code block's text for the frame, which has no clipboard of its own,
 * and tells it how that went. The caller checks first that the frame shows a
 * version uploaded as Markdown: any other document could imitate the button
 * and fill the reader's clipboard on their next click. A message without a
 * click gets nothing.
 */
export function copyFromPreview(frame: HTMLIFrameElement | null, text: string): void {
  if (!readerIsActing()) {
    sendToPreview(frame, { type: "copied", ok: false });
    return;
  }
  navigator.clipboard.writeText(text).then(
    () => sendToPreview(frame, { type: "copied", ok: true }),
    () => sendToPreview(frame, { type: "copied", ok: false }),
  );
}

/**
 * Puts the frame's fragment on this page's address, so a copied address opens
 * the artifact at the same part. The frame's own navigation already added a
 * history entry, so this replaces the current one.
 */
export function showFragment(hash: string): void {
  const url = new URL(window.location.href);
  url.hash = hash;
  window.history.replaceState(window.history.state, "", url);
}

/**
 * Whether the reader clicked recently, in the frame or on this page: the
 * browser does not say which. A document writing entries with no click at all
 * gets nothing. A browser without the API is refused: a write is not worth
 * the guess.
 */
export function readerIsActing(): boolean {
  return navigator.userActivation?.isActive === true;
}

/** Listens for messages from one frame only. Other windows are ignored. */
export function usePreviewBridge(
  frame: RefObject<HTMLIFrameElement | null>,
  onMessage: (message: BridgeMessage) => void,
): void {
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      const window = frame.current?.contentWindow;
      if (!window || event.source !== window) return;
      const message = readBridgeMessage(event.data);
      if (message) onMessage(message);
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, [frame, onMessage]);
}
