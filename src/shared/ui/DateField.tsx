import { useEffect, useId, useRef, useState } from "react";
import { CalendarIcon } from "lucide-react";
import { Button } from "./button";
import { Calendar } from "./calendar";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { formatDate, parseDateInput } from "../format/date";
import { cn } from "./utils";

const HINT = "Type the date as day/month/year, for example 22/12/2026.";

function toDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function toIso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * One day, shown as "22 Dec 2026". Type it (22/12/2026 works) or pick it from the
 * calendar. A hidden input carries the ISO day ("2026-12-22") under `name`, so forms
 * send what the API expects. The visible box is marked `data-date-for={name}`.
 */
export function DateField({
  name,
  id,
  value,
  defaultValue,
  onChange,
  required = false,
  disabled = false,
  invalid,
  className,
  placeholder = "dd/mm/yyyy",
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
}: {
  name?: string;
  id?: string;
  /** Controlled ISO day; omit to let the field keep its own value. */
  value?: string;
  defaultValue?: string | null;
  onChange?: (iso: string) => void;
  required?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
  placeholder?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
}) {
  const own = useId();
  const inputId = id ?? own;
  const [iso, setIso] = useState(value ?? defaultValue ?? "");
  const [text, setText] = useState(formatDate(value ?? defaultValue ?? ""));
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);

  // A controlled value that changes from outside replaces what is shown.
  useEffect(() => {
    if (value === undefined || value === iso) return;
    setIso(value);
    setText(formatDate(value));
  }, [value]);

  useEffect(() => {
    box.current?.setCustomValidity(text.trim() && !iso ? HINT : "");
  }, [text, iso]);

  function commit(next: string, shown: string) {
    setIso(next);
    setText(shown);
    if (next !== iso) onChange?.(next);
  }

  return (
    <div ref={wrap} className={cn("relative flex w-full", className)}>
      <input
        ref={box}
        id={inputId}
        type="text"
        inputMode="text"
        autoComplete="off"
        data-date-for={name}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        value={text}
        className="date-field-input pr-10"
        onChange={(e) => {
          const t = e.target.value;
          const parsed = parseDateInput(t);
          setText(t);
          if (parsed !== iso) {
            setIso(parsed);
            onChange?.(parsed);
          }
        }}
        onBlur={() => {
          if (iso) setText(formatDate(iso));
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && e.altKey) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      />
      {name && <input type="hidden" name={name} value={iso} />}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={disabled}
            aria-label="Choose from calendar"
            className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground"
          >
            <CalendarIcon className="size-4" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="end">
          <Calendar
            mode="single"
            selected={iso ? toDate(iso) : undefined}
            defaultMonth={iso ? toDate(iso) : undefined}
            captionLayout="dropdown"
            startMonth={new Date(1950, 0)}
            endMonth={new Date(new Date().getFullYear() + 5, 11)}
            onSelect={(d) => {
              if (d) {
                const next = toIso(d);
                commit(next, formatDate(next));
                // Lets the surrounding form notice the change (unsaved-changes guard).
                wrap.current?.dispatchEvent(
                  new Event("input", { bubbles: true }),
                );
              }
              setOpen(false);
              box.current?.focus();
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
