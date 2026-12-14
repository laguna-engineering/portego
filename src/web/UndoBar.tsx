import { useEffect, useRef, useState } from "react";
import { ApiError } from "./api.ts";

/** A change that just happened and the call that takes it back. */
export type Undo = { message: string; undo: () => Promise<void> };

/** How long the bar stays when nobody points at it or focuses it. */
export const UNDO_SHOWN_MS = 10_000;

/**
 * Says what a delete did, with Undo and a way to the trash. It stays while
 * the pointer or the focus is on it, so it never goes away mid-click.
 */
export function UndoBar({
  undo,
  onOpenTrash,
  onDone,
}: {
  undo: Undo;
  onOpenTrash: () => void;
  onDone: () => void;
}) {
  const [held, setHeld] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });

  useEffect(() => {
    if (held || busy || problem) return;
    const timer = window.setTimeout(() => done.current(), UNDO_SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [held, busy, problem]);

  async function takeBack() {
    setBusy(true);
    setProblem(null);
    try {
      await undo.undo();
      done.current();
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : "Could not undo the delete.");
      setBusy(false);
    }
  }

  return (
    <div
      className="undo-bar"
      role="status"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHeld(false);
      }}
    >
      <p>{problem ?? undo.message}</p>
      <button type="button" className="link" disabled={busy} onClick={() => void takeBack()}>
        Undo
      </button>
      <button type="button" className="link" onClick={onOpenTrash}>
        Open trash
      </button>
      <button type="button" className="link" aria-label="Close" onClick={() => done.current()}>
        ×
      </button>
    </div>
  );
}
