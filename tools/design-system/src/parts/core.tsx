import type { ReactNode } from "react";
import * as Icons from "../../../../src/web/Icons.tsx";

// Set by build.ts: the app's logos as data URIs, so the bundle works on any origin.
declare const __LOGO_MARK__: string;
declare const __LOGO_FULL__: string;

export const ASSETS = { logoMark: __LOGO_MARK__, logoFull: __LOGO_FULL__ };

export type ButtonProps = {
  variant?: "default" | "primary" | "danger" | "link";
  icon?: ReactNode;
  iconOnly?: boolean;
  pressed?: boolean;
  /** Accent border without aria-pressed, e.g. a watched folder. */
  active?: boolean;
  /** The unread dot on an icon-only button. */
  dot?: boolean;
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
  onClick?: () => void;
  children?: ReactNode;
};

export function Button({
  variant = "default",
  icon,
  iconOnly,
  pressed,
  active,
  dot,
  disabled,
  type = "button",
  className,
  onClick,
  children,
}: ButtonProps) {
  const classes = [
    variant === "default" ? null : variant,
    icon ? "icon-button" : null,
    icon && iconOnly ? "icon-only" : null,
    className ?? null,
  ].filter(Boolean);
  return (
    <button
      type={type}
      className={classes.join(" ") || undefined}
      aria-pressed={pressed === undefined ? undefined : pressed}
      data-active={active ? "" : undefined}
      data-dot={dot ? "" : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      {icon && iconOnly ? <span>{children}</span> : children}
    </button>
  );
}

export function Badge({
  variant = "default",
  children,
}: {
  variant?: "default" | "solved" | "change" | "unread";
  children?: ReactNode;
}) {
  return <span className={variant === "default" ? "badge" : `badge ${variant}`}>{children}</span>;
}

export function Chip({
  selected = false,
  onClick,
  children,
}: {
  selected?: boolean;
  onClick?: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className={selected ? "chip selected" : "chip"}
      aria-pressed={selected}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** A row of chips with a visually hidden legend. */
export function Chips({ legend, children }: { legend: string; children?: ReactNode }) {
  return (
    <fieldset className="chips">
      <legend>{legend}</legend>
      {children}
    </fieldset>
  );
}

const ICONS = Object.entries(Icons).filter(([name]) => name.endsWith("Icon"));

/** Every glyph of src/web/Icons.tsx, with its name. */
export function IconSet() {
  return (
    <ul className="ds-icon-grid">
      {ICONS.map(([name, Glyph]) => (
        <li key={name}>
          <Glyph />
          <code>{name}</code>
        </li>
      ))}
    </ul>
  );
}
