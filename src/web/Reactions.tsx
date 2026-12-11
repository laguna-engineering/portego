import { Fragment, lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import type { Reaction } from "./api.ts";
import { ReactIcon } from "./Icons.tsx";
import { QUICK_REACTIONS } from "./reaction-emoji.ts";

// The full list of emoji is large, so it loads only when a reader asks for it.
const EmojiPicker = lazy(() => import("./EmojiPicker.tsx"));

type ReactionsProps = {
  reactions: Reaction[];
  currentUserId: string;
  /** Adds the reader's emoji when `reacted`, removes it otherwise. */
  onReact: (emoji: string, reacted: boolean) => void;
};

function quickName(emoji: string): string | undefined {
  return QUICK_REACTIONS.find((quick) => quick.emoji === emoji)?.name;
}

/** "Maya Chen, Priya Raman and you". */
function whoReacted(authors: Reaction["authors"], currentUserId: string): string {
  const names = authors
    .filter((author) => author.id !== currentUserId)
    .map((author) => author.name);
  if (authors.some((author) => author.id === currentUserId)) names.push("you");
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function moveFocus(event: React.KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (step === undefined && event.key !== "Home" && event.key !== "End") return;
  const buttons = [...event.currentTarget.querySelectorAll("button")];
  const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : (current + (step ?? 0) + buttons.length) % buttons.length;
  event.preventDefault();
  buttons[next]?.focus();
}

/**
 * The reactions under a comment: one chip per emoji, then a button that opens
 * the quick row, and from there the full picker.
 */
export function Reactions({ reactions, currentUserId, onReact }: ReactionsProps) {
  const [open, setOpen] = useState<"quick" | "all" | null>(null);
  const [optionName, setOptionName] = useState<string | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const tipPrefix = useId();
  const mine = new Set(
    reactions
      .filter((reaction) => reaction.authors.some((author) => author.id === currentUserId))
      .map((reaction) => reaction.emoji),
  );

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(null);
      opener.current?.focus();
    }
    function onPointerDown(event: PointerEvent) {
      if (!row.current?.contains(event.target as Node)) setOpen(null);
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  // The panel scrolls, so a popover under the last comment may start out of view.
  useEffect(() => {
    if (!open) return;
    popover.current?.scrollIntoView?.({ block: "nearest" });
    if (open === "quick") popover.current?.querySelector("button")?.focus();
  }, [open]);

  function choose(emoji: string) {
    onReact(emoji, !mine.has(emoji));
    setOpen(null);
    opener.current?.focus();
  }

  return (
    <div className="reactions" ref={row}>
      {reactions.map((reaction, index) => {
        const reacted = mine.has(reaction.emoji);
        const count = reaction.authors.length;
        const name = quickName(reaction.emoji);
        const tipId = `${tipPrefix}-${index}`;
        return (
          <Fragment key={reaction.emoji}>
            <button
              type="button"
              className="reaction"
              aria-pressed={reacted}
              aria-label={`${reaction.emoji} ${count}${
                reacted ? ", including you. Remove your reaction" : ". Add your reaction"
              }`}
              aria-describedby={tipId}
              onClick={() => onReact(reaction.emoji, !reacted)}
            >
              <span aria-hidden="true">{reaction.emoji}</span>
              <span aria-hidden="true" className="reaction-count">
                {count}
              </span>
            </button>
            <span role="tooltip" id={tipId} className="reaction-tip">
              {name ? `${name}: ` : ""}
              {whoReacted(reaction.authors, currentUserId)}
            </span>
          </Fragment>
        );
      })}
      <button
        ref={opener}
        type="button"
        className="icon-button icon-only reaction-add"
        aria-haspopup="dialog"
        aria-expanded={open !== null}
        onClick={() => setOpen(open ? null : "quick")}
      >
        <ReactIcon />
        <span>Add reaction</span>
      </button>
      {open ? (
        <div
          ref={popover}
          className={`popover reaction-popover${open === "all" ? " all" : ""}`}
          role="dialog"
          aria-label={open === "all" ? "All emoji" : "Reactions"}
        >
          {open === "quick" ? (
            <>
              {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would bring a form's border and legend to a row of buttons. */}
              <div
                className="reaction-quick"
                role="group"
                aria-label="React with"
                onKeyDown={moveFocus}
              >
                {QUICK_REACTIONS.map(({ emoji, name }) => (
                  <button
                    key={emoji}
                    type="button"
                    className="reaction-option"
                    aria-pressed={mine.has(emoji)}
                    aria-label={`${name} ${emoji}`}
                    onClick={() => choose(emoji)}
                    onFocus={() => setOptionName(name)}
                    onPointerEnter={() => setOptionName(name)}
                  >
                    {emoji}
                  </button>
                ))}
                <button
                  type="button"
                  className="reaction-more"
                  onClick={() => setOpen("all")}
                  onFocus={() => setOptionName("All emoji")}
                  onPointerEnter={() => setOptionName("All emoji")}
                >
                  More
                </button>
              </div>
              <p className="reaction-option-name" aria-hidden="true">
                {optionName ?? " "}
              </p>
              {reactions.length > 0 ? (
                <div className="reaction-who">
                  {reactions.map((reaction) => (
                    <p key={reaction.emoji}>
                      <span aria-hidden="true">{reaction.emoji}</span>
                      <span>{whoReacted(reaction.authors, currentUserId)}</span>
                    </p>
                  ))}
                </div>
              ) : null}
            </>
          ) : (
            <Suspense fallback={<p className="hint">Loading emoji...</p>}>
              <EmojiPicker selected={mine} onPick={choose} />
            </Suspense>
          )}
        </div>
      ) : null}
    </div>
  );
}
