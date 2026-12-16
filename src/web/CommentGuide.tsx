import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { type BridgeMessage, type CommentMark, usePreviewBridge } from "./preview-bridge.ts";

type Props = {
  frameRef: RefObject<HTMLIFrameElement | null>;
  /** The passages painted in the artifact. A mark for anything else is dropped. */
  highlights: { id: string; solved?: boolean }[];
  focusedId: string | null;
  onReveal: (commentId: string) => void;
};

type Viewport = { top: number; height: number };

function showViewport(element: HTMLElement | null, viewport: Viewport) {
  if (!element) return;
  element.style.top = `${viewport.top * 100}%`;
  element.style.height = `${viewport.height * 100}%`;
}

/**
 * A strip beside the artifact's scrollbar that marks where each comment's
 * passage is and reveals it when clicked. The frame reports the positions,
 * because the parent cannot see into it.
 */
export function CommentGuide({ frameRef, highlights, focusedId, onReveal }: Props) {
  const [marks, setMarks] = useState<CommentMark[]>([]);
  const [scrolls, setScrolls] = useState(false);
  const viewport = useRef<Viewport>({ top: 0, height: 1 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const marksKey = useRef("");

  // The frame reports on every scroll, so only a change in the marks renders again.
  const onMessage = useCallback((message: BridgeMessage) => {
    if (message.type === "ready") {
      marksKey.current = "";
      setMarks([]);
      return;
    }
    if (message.type !== "layout") return;
    viewport.current = { top: message.top, height: message.height };
    showViewport(viewportRef.current, viewport.current);
    setScrolls(message.height < 1);
    const key = JSON.stringify(message.marks);
    if (key === marksKey.current) return;
    marksKey.current = key;
    setMarks(message.marks);
  }, []);
  usePreviewBridge(frameRef, onMessage);

  const painted = new Map(highlights.map((highlight) => [highlight.id, highlight]));
  const seen = new Set<string>();
  const shown = marks
    .filter((mark) => painted.has(mark.id) && !seen.has(mark.id) && seen.add(mark.id))
    .sort((first, second) => first.top - second.top);
  const visible = scrolls && shown.length > 0;

  useLayoutEffect(() => {
    if (visible) showViewport(viewportRef.current, viewport.current);
  }, [visible]);

  if (!visible) return null;
  return (
    <nav className="comment-guide" aria-label="Comments in the artifact">
      <div className="comment-guide-viewport" ref={viewportRef} />
      {shown.map((mark, index) => {
        const solved = painted.get(mark.id)?.solved === true;
        const state = mark.id === focusedId ? " active" : solved ? " solved" : "";
        return (
          <button
            key={mark.id}
            type="button"
            className={`comment-guide-mark${state}`}
            style={{ top: `${mark.top * 100}%`, height: `${mark.height * 100}%` }}
            aria-label={`Comment ${index + 1} of ${shown.length}${solved ? ", solved" : ""}`}
            aria-current={mark.id === focusedId ? "true" : undefined}
            onClick={() => onReveal(mark.id)}
          />
        );
      })}
    </nav>
  );
}
