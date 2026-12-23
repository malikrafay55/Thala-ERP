import { useEffect, useState } from "react";
import { request } from "../api/client";
import { Combobox, type ComboOption } from "./Combobox";

/**
 * A searchable picker whose options come from the server a few at a time
 * (`path?q=...&limit=25`), so a long list of donors or families is never read whole.
 * The chosen id is sent with the form under `name`.
 */
export function RemotePicker<T extends { id: string }>({
  label,
  name,
  path,
  value,
  selected,
  pick,
  option,
  exclude,
  required = false,
  placeholder = "Type a name or phone number",
  empty = "No matches. Type more of the name or number.",
}: {
  label: string;
  name: string;
  /** List endpoint, with or without its own filters. */
  path: string;
  value: string;
  /** The chosen record, so its name shows even when it is not in the current results. */
  selected?: T;
  pick: (row: T | undefined) => void;
  option: (row: T) => Omit<ComboOption, "value">;
  /** An id left out of the results (for example the donor a donation moves away from). */
  exclude?: string;
  required?: boolean;
  placeholder?: string;
  empty?: string;
}) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState<T[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const lookup = new AbortController();
    const q = text.trim().slice(0, 100);
    const timer = setTimeout(
      () => {
        request<T[]>(
          path +
            (path.includes("?") ? "&" : "?") +
            new URLSearchParams({ ...(q ? { q } : {}), limit: "25" }),
          "GET",
          undefined,
          undefined,
          undefined,
          lookup.signal,
        )
          .then((r) => {
            setRows(r.data);
            setError("");
          })
          .catch((e) => {
            if (!lookup.signal.aborted) setError((e as Error).message);
          });
      },
      q ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      lookup.abort();
    };
  }, [path, text]);
  const shown = rows.filter((r) => r.id !== exclude);
  if (selected && !shown.some((r) => r.id === selected.id))
    shown.unshift(selected);
  return (
    <>
      <Combobox
        label={label}
        value={value}
        required={required}
        placeholder={placeholder}
        filter={false}
        onText={setText}
        empty={error || empty}
        options={shown.map((r) => ({ value: r.id, ...option(r) }))}
        change={(id) => pick(shown.find((r) => r.id === id))}
      />
      <input type="hidden" name={name} value={value} />
    </>
  );
}
