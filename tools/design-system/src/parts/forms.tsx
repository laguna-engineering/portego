import { type ReactNode, useState } from "react";

type FieldProps = {
  label?: string;
  id?: string;
  placeholder?: string;
  defaultValue?: string;
  disabled?: boolean;
};

export function TextField({
  label,
  id = "field",
  type = "text",
  placeholder,
  defaultValue,
  disabled,
}: FieldProps & { type?: string }) {
  return (
    <div>
      {label ? <label htmlFor={id}>{label}</label> : null}
      <input
        id={id}
        type={type}
        placeholder={placeholder}
        defaultValue={defaultValue}
        disabled={disabled}
      />
    </div>
  );
}

export function TextArea({
  label,
  id = "area",
  placeholder,
  defaultValue,
  disabled,
  rows = 3,
}: FieldProps & { rows?: number }) {
  return (
    <div>
      {label ? <label htmlFor={id}>{label}</label> : null}
      <textarea
        id={id}
        rows={rows}
        placeholder={placeholder}
        defaultValue={defaultValue}
        disabled={disabled}
      />
    </div>
  );
}

export function Select({
  label,
  id = "select",
  options,
  defaultValue,
  disabled,
}: FieldProps & { options: { value: string; label: string }[] }) {
  return (
    <div>
      {label ? <label htmlFor={id}>{label}</label> : null}
      <select id={id} defaultValue={defaultValue} disabled={disabled}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** A checkbox with its label after it ("Show archived"), or a switch ("Show solved"). */
export function Toggle({
  checked,
  switch: isSwitch = false,
  disabled,
  children,
}: {
  checked?: boolean;
  switch?: boolean;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const [on, setOn] = useState(Boolean(checked));
  return (
    <label className={isSwitch ? "solved-switch" : "toggle"}>
      <input
        type="checkbox"
        role={isSwitch ? "switch" : undefined}
        aria-checked={isSwitch ? on : undefined}
        checked={on}
        disabled={disabled}
        onChange={(event) => setOn(event.target.checked)}
      />
      {children}
    </label>
  );
}
