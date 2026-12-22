import { type ReactNode, useEffect, useRef } from "react";

export type HeaderAction = {
  id: string;
  label: string;
  icon: ReactNode;
  onSelect?: () => void;
  /** Present on the one action that is a link and not a button. */
  download?: { href: string; filename: string };
  disabled?: boolean;
  pressed?: boolean;
  expanded?: boolean;
  /** The id of the element this button opens and closes. */
  controls?: string;
  keepsMenuOpen?: boolean;
  /** Puts a dot on the button or menu row, e.g. when the artifact has tags. */
  dot?: boolean;
  /**
   * Puts a number on the header button, with what it counts for screen
   * readers. A read count shows as an outline.
   */
  count?: { value: number; description: string; read?: boolean };
  /** Colours the button or menu row, e.g. while the reader watches the artifact. */
  active?: boolean;
};

export function HeaderControl({
  action,
  className,
  onDone,
}: {
  action: HeaderAction;
  className: string;
  onDone?: () => void;
}) {
  if (action.download) {
    return (
      <a
        className={`button ${className}`}
        href={action.download.href}
        download={action.download.filename}
        onClick={onDone}
      >
        {action.icon}
        <span>{action.label}</span>
      </a>
    );
  }
  return (
    <button
      type="button"
      className={className}
      disabled={action.disabled}
      aria-pressed={action.pressed}
      aria-expanded={action.expanded}
      aria-controls={action.controls}
      data-dot={action.dot || undefined}
      data-active={action.active || undefined}
      aria-description={action.count?.description}
      onClick={() => {
        action.onSelect?.();
        onDone?.();
      }}
    >
      {action.icon}
      <span>{action.label}</span>
      {action.count ? (
        <b className={action.count.read ? "count-badge read" : "count-badge"} aria-hidden="true">
          {action.count.value > 99 ? "99+" : action.count.value}
        </b>
      ) : null}
    </button>
  );
}

/** The header's less used actions, in groups, under its More button. */
export function MoreMenu({
  groups,
  label = "More actions",
  onClose,
}: {
  groups: { id: string; actions: HeaderAction[]; phoneOnly?: boolean }[];
  label?: string;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);

  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const rows = [...(panel.current?.querySelectorAll<HTMLElement>(".menu-row") ?? [])];
    // The phone-only rows are hidden on a wider screen.
    (rows.find((row) => row.getClientRects().length > 0) ?? rows[0])?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return (
    <>
      {/* Clicks on the artifact's frame never reach this document, so an element has to catch them. */}
      <button
        type="button"
        className="popover-backdrop"
        aria-hidden="true"
        tabIndex={-1}
        onClick={onClose}
      />
      <div ref={panel} className="popover more-menu" role="dialog" aria-label={label}>
        {groups.map(({ id, actions, phoneOnly }) =>
          actions.length > 0 ? (
            <div key={id} className={phoneOnly ? "menu-group phone-only" : "menu-group"}>
              {actions.map((action) => (
                <HeaderControl
                  key={action.id}
                  // Closes first: an action that opens another popover replaces this one.
                  action={
                    action.keepsMenuOpen || !action.onSelect
                      ? action
                      : {
                          ...action,
                          onSelect: () => {
                            onClose();
                            action.onSelect?.();
                          },
                        }
                  }
                  className="menu-row"
                  onDone={action.download ? onClose : undefined}
                />
              ))}
            </div>
          ) : null,
        )}
      </div>
    </>
  );
}
