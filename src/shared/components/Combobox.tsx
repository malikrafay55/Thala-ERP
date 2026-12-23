import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";

export type ComboOption = { value: string; label: string; hint?: string };

const normal = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Searchable select. Typing filters the list; arrow keys move, Enter picks, Escape closes.
 * With `create`, a typed name that is not in the list offers an inline "+ Add" row.
 */
export function Combobox({
  label,
  options,
  value,
  change,
  placeholder = "Search or select",
  disabledText,
  disabled = false,
  required = false,
  create,
  createText = (q: string) => `Add "${q}"`,
  empty = "No matches",
  filter = true,
  onText,
}: {
  label: string;
  options: ComboOption[];
  value: string;
  change: (value: string) => void;
  placeholder?: string;
  /** Shown as the placeholder while disabled, e.g. "Select a District first". */
  disabledText?: string;
  disabled?: boolean;
  required?: boolean;
  create?: (text: string) => void;
  /** Label of the add row; `exists` is true when the typed name matches an option exactly. */
  createText?: (text: string, exists: boolean) => string;
  empty?: string;
  /** False when the options already come searched from the server. */
  filter?: boolean;
  /** Called with the typed text, for options searched on the server. */
  onText?: (text: string) => void;
}) {
  const id = useId(),
    list = id + "-list",
    input = useRef<HTMLInputElement>(null),
    selected = options.find((o) => o.value === value),
    [text, setText] = useState(selected?.label ?? ""),
    [open, setOpen] = useState(false),
    [active, setActive] = useState(0),
    [typing, setTyping] = useState(false);

  useEffect(() => {
    if (!typing) setText(selected?.label ?? "");
  }, [selected?.label, typing]);

  const shown = useMemo(() => {
    const q = typing && filter ? normal(text) : "";
    return q
      ? options.filter((o) =>
          normal(o.label + " " + (o.hint ?? "")).includes(q),
        )
      : options;
  }, [options, text, typing, filter]);
  const query = text.trim(),
    exact = options.some((o) => normal(o.label) === normal(query)),
    canCreate = !!create && typing && !!query,
    rows = shown.length + (canCreate ? 1 : 0);

  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.setCustomValidity(
      required && !disabled && !value
        ? `Select ${label.toLowerCase()} from the list`
        : typing && query && !selected
          ? `Choose ${label.toLowerCase()} from the list${create ? " or add it" : ""}`
          : "",
    );
  }, [required, disabled, value, typing, query, selected, label, create]);

  function pick(o: ComboOption) {
    change(o.value);
    setText(o.label);
    setTyping(false);
    setOpen(false);
  }
  function make() {
    create?.(query);
    setTyping(false);
    setOpen(false);
  }
  function close() {
    setOpen(false);
    if (!typing) return;
    const match = options.find((o) => normal(o.label) === normal(text));
    if (match && !create) pick(match);
    else if (!query) {
      setTyping(false);
      if (!required) change("");
    }
  }
  return (
    <label className="combo">
      {label}
      <span className="combo-field">
        <input
          ref={input}
          role="combobox"
          aria-expanded={open}
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={open && rows ? `${id}-${active}` : undefined}
          autoComplete="off"
          value={text}
          disabled={disabled}
          placeholder={disabled ? disabledText : placeholder}
          onFocus={() => {
            setOpen(true);
            setActive(0);
          }}
          onBlur={() => setTimeout(close, 120)}
          onChange={(e) => {
            setText(e.target.value);
            onText?.(e.target.value);
            setTyping(true);
            setOpen(true);
            setActive(0);
            if (value) change("");
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(a + 1, Math.max(rows - 1, 0)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter" && open && rows) {
              e.preventDefault();
              if (active < shown.length) pick(shown[active]);
              else make();
            } else if (e.key === "Escape") {
              setOpen(false);
              setTyping(false);
              setText(selected?.label ?? "");
            }
          }}
        />
        <ChevronDown size={16} aria-hidden />
      </span>
      {open && !disabled && (
        <ul className="combo-list" role="listbox" id={list}>
          {shown.map((o, i) => (
            <li
              key={o.value}
              id={`${id}-${i}`}
              role="option"
              aria-selected={o.value === value}
              className={i === active ? "active" : ""}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span>{o.label}</span>
              {o.hint && <small>{o.hint}</small>}
            </li>
          ))}
          {canCreate && (
            <li
              id={`${id}-${shown.length}`}
              role="option"
              aria-selected={false}
              className={"create " + (active === shown.length ? "active" : "")}
              onMouseDown={(e) => {
                e.preventDefault();
                make();
              }}
              onMouseEnter={() => setActive(shown.length)}
            >
              <Plus size={15} aria-hidden />
              <span>{createText(query, exact)}</span>
            </li>
          )}
          {!rows && <li className="combo-empty">{empty}</li>}
        </ul>
      )}
    </label>
  );
}
