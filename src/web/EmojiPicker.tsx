import { useEffect, useId, useMemo, useRef, useState } from "react";
import groups from "unicode-emoji-json/data-by-group.json";
import { readFrequent } from "./reaction-emoji.ts";

type Emoji = { emoji: string; name: string };

const SHORT_LABELS: Record<string, string> = {
  smileys_emotion: "Smileys",
  people_body: "People",
  animals_nature: "Nature",
  food_drink: "Food",
  travel_places: "Travel",
  activities: "Activities",
  objects: "Objects",
  symbols: "Symbols",
  flags: "Flags",
};

const CATEGORIES = groups.map((group) => ({
  id: group.slug,
  label: SHORT_LABELS[group.slug] ?? group.name,
  emoji: group.emojis.map(({ emoji, name }): Emoji => ({ emoji, name })),
}));

const ALL = CATEGORIES.flatMap((category) => category.emoji);
const BY_EMOJI = new Map(ALL.map((entry) => [entry.emoji, entry]));

/** Matches the grid's columns in app.css, for moving up and down a row. */
const COLUMNS = 8;

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function moveInGrid(event: React.KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[event.key];
  if (step === undefined) return;
  const buttons = [...event.currentTarget.querySelectorAll("button")];
  const next = buttons[buttons.indexOf(document.activeElement as HTMLButtonElement) + step];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

/** Every emoji, by category or by name. Loaded on demand from Reactions. */
export default function EmojiPicker({
  selected,
  onPick,
}: {
  /** The reader's own reactions, which a pick removes. */
  selected: Set<string>;
  onPick: (emoji: string) => void;
}) {
  const frequent = useMemo(() => readFrequent().flatMap((emoji) => BY_EMOJI.get(emoji) ?? []), []);
  const [category, setCategory] = useState(
    frequent.length > 0 ? "frequent" : (CATEGORIES[0]?.id ?? ""),
  );
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<Emoji | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const searchId = useId();

  // It loads after the popover opened, so the popover's own scroll saw only a placeholder.
  useEffect(() => {
    root.current?.scrollIntoView?.({ block: "nearest" });
    search.current?.focus({ preventScroll: true });
  }, []);

  const words = query.trim().toLowerCase();
  const shown = words
    ? ALL.filter((entry) => entry.name.includes(words))
    : category === "frequent"
      ? frequent
      : (CATEGORIES.find((entry) => entry.id === category)?.emoji ?? []);
  const tabs = [
    ...(frequent.length > 0 ? [{ id: "frequent", label: "Frequent" }] : []),
    ...CATEGORIES,
  ];

  return (
    <div className="emoji-picker" ref={root}>
      <label htmlFor={searchId}>Search emoji</label>
      <input
        ref={search}
        id={searchId}
        type="search"
        autoComplete="off"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          const first = shown[0];
          if (event.key !== "Enter" || !words || !first) return;
          event.preventDefault();
          onPick(first.emoji);
        }}
      />
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would bring a form's border and legend to a row of buttons. */}
      <div className="emoji-categories" role="group" aria-label="Categories">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`chip${!words && tab.id === category ? " selected" : ""}`}
            aria-pressed={!words && tab.id === category}
            onClick={() => {
              setQuery("");
              setCategory(tab.id);
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="hint">No emoji match “{query.trim()}”.</p>
      ) : (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset would bring a form's border and legend to a grid of buttons.
        <div
          className="emoji-grid"
          role="group"
          aria-label={words ? "Matching emoji" : tabs.find((tab) => tab.id === category)?.label}
          onKeyDown={moveInGrid}
        >
          {shown.map((entry) => (
            <button
              key={entry.emoji}
              type="button"
              aria-label={capitalize(entry.name)}
              aria-pressed={selected.has(entry.emoji)}
              onClick={() => onPick(entry.emoji)}
              onFocus={() => setActive(entry)}
              onPointerEnter={() => setActive(entry)}
            >
              {entry.emoji}
            </button>
          ))}
        </div>
      )}
      <p className="emoji-active" aria-hidden="true">
        {active ? `${active.emoji} ${capitalize(active.name)}. Press Enter to react.` : " "}
      </p>
    </div>
  );
}
