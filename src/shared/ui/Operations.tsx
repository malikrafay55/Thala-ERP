import { Seal, useEmergency } from "./License";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Session, PrintData, Location, Report } from "../api/generated";
import { Button } from "./button";
import { money } from "./Finance";
import { request, all, ApiError } from "../api/client";
export type Access = Session["permissions"];
export const can = (p: Access, m: string) => !!p[m] && p[m] !== "none",
  edit = (p: Access, m: string) => ["edit", "full_void"].includes(p[m] ?? "");
export const groups = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"];
export function query(f: Record<string, string>) {
  return "?" + new URLSearchParams(Object.entries(f).filter(([, v]) => !!v));
}
export function useRows<T>(path: string, paged = false) {
  const [state, set] = useState<{ path: string; data?: T[]; error?: string }>(),
    [tick, bump] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    // Leaving the screen or changing the filter cancels the requests in flight.
    const lookup = new AbortController();
    (paged
      ? all<T>(path, lookup.signal)
      : request<T[]>(
          path,
          "GET",
          undefined,
          undefined,
          undefined,
          lookup.signal,
        ).then((r) => r.data)
    )
      .then((data) => {
        if (live) set({ path, data });
      })
      .catch((e) => {
        if (live) set({ path, error: e.message });
      });
    return () => {
      live = false;
      lookup.abort();
    };
  }, [path, tick]);
  return {
    rows: state?.path === path ? (state.data ?? []) : [],
    error:
      state?.path === path && state.error ? (
        <p role="alert">{state.error}</p>
      ) : null,
    refresh: () => bump((n) => n + 1),
  };
}
/** One object read from the API (not a list); `data` stays undefined until it arrives. */
export function useOne<T>(path: string) {
  const [state, set] = useState<{ path: string; data?: T; error?: string }>(),
    [tick, bump] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    const lookup = new AbortController();
    request<T>(path, "GET", undefined, undefined, undefined, lookup.signal)
      .then((r) => {
        if (live) set({ path, data: r.data });
      })
      .catch((e) => {
        if (live) set({ path, error: e.message });
      });
    return () => {
      live = false;
      lookup.abort();
    };
  }, [path, tick]);
  return {
    data: state?.path === path ? state.data : undefined,
    error:
      state?.path === path && state.error ? (
        <p role="alert">{state.error}</p>
      ) : null,
    refresh: () => bump((n) => n + 1),
  };
}
// Server cursors are opaque. A filter change or refresh starts a new sequence.
export function usePages<T>(path: string) {
  const [version, refresh] = useState(0);
  const [state, set] = useState<{
    path: string;
    version: number;
    rows: T[];
    next?: string | null;
    error?: string;
  }>();
  const [page, move] = useState<{
    path: string;
    version: number;
    cursor: string;
  }>();
  const cursor =
    page?.path === path && page.version === version ? page.cursor : undefined;
  useEffect(() => {
    let live = true;
    const lookup = new AbortController();
    const url =
      path +
      (path.includes("?") ? "&" : "?") +
      "limit=50" +
      (cursor ? "&cursor=" + encodeURIComponent(cursor) : "");
    void request<T[]>(
      url,
      "GET",
      undefined,
      undefined,
      undefined,
      lookup.signal,
    )
      .then(({ data, meta }) => {
        if (live)
          set((old) => ({
            path,
            version,
            next: meta.next_cursor,
            rows:
              cursor && old?.path === path && old.version === version
                ? [...old.rows, ...data]
                : data,
          }));
      })
      .catch((e) => {
        // A cursor from before a restart: start the list again.
        if (live && e instanceof ApiError && e.code === "STALE_CURSOR") {
          refresh((v) => v + 1);
          return;
        }
        if (live)
          set((old) => ({
            path,
            version,
            rows: old?.path === path ? old.rows : [],
            error: e.message,
          }));
      });
    return () => {
      live = false;
      lookup.abort();
    };
  }, [path, version, cursor]);
  useEffect(() => {
    move(undefined);
  }, [path]);
  const current =
    state?.path === path && state.version === version ? state : undefined;
  const next = current?.next;
  return {
    rows: current?.rows ?? [],
    /** True until the first page of the current filter has arrived or failed. */
    loading: !current,
    refresh: () => refresh((v) => v + 1),
    error: current?.error ? <p role="alert">{current.error}</p> : null,
    more: next && (
      <Button
        type="button"
        disabled={cursor === next}
        onClick={() => move({ path, version, cursor: next })}
      >
        Load more
      </Button>
    ),
  };
}
export function Select({
  label,
  name,
  items,
  value,
  change,
  blank,
  initial,
}: {
  label: string;
  name: string;
  items: string[] | [string, string][];
  value?: string;
  change?: (v: string) => void;
  blank?: string;
  initial?: string;
}) {
  return (
    <label>
      {label}
      <select
        required={!blank}
        name={name}
        defaultValue={initial}
        value={value}
        onChange={(e) => change?.(e.target.value)}
      >
        {blank && <option value="">{blank}</option>}
        {items.map((i) => {
          const [id, text] =
            typeof i === "string" ? [i, i.replaceAll("_", " ")] : i;
          return (
            <option key={id} value={id}>
              {text}
            </option>
          );
        })}
      </select>
    </label>
  );
}
export type Region = {
  district_id: string;
  tehsil_id: string;
  village_id: string;
};
export const empty = { district_id: "", tehsil_id: "", village_id: "" };
export function Area({
  value,
  change,
  required = false,
}: {
  value: Region;
  change: (v: Region) => void;
  required?: boolean;
}) {
  const d = useRows<Location>("/districts", true),
    t = useRows<Location>("/tehsils", true),
    v = useRows<Location>("/villages", true);
  const opt = (x: Location): [string, string] => [x.id, x.name];
  return (
    <>
      {d.error || t.error || v.error}
      <Select
        name="district_id"
        label="District"
        value={value.district_id}
        blank={required ? "Select" : "All districts"}
        items={d.rows.map(opt)}
        change={(id) => change({ ...empty, district_id: id })}
      />
      <Select
        name="tehsil_id"
        label="Tehsil"
        value={value.tehsil_id}
        blank={required ? "Select" : "All tehsils"}
        items={t.rows
          .filter((x) => x.district_id === value.district_id)
          .map(opt)}
        change={(id) => change({ ...value, tehsil_id: id, village_id: "" })}
      />
      <Select
        name="village_id"
        label="Village"
        value={value.village_id}
        blank={required ? "Select" : "All villages"}
        items={v.rows.filter((x) => x.tehsil_id === value.tehsil_id).map(opt)}
        change={(id) => change({ ...value, village_id: id })}
      />
    </>
  );
}
export function Table({ r }: { r: Report }) {
  // A report whose last row is its Total (the weekly blood sheet) shows it as the footer.
  const last = r.rows[r.rows.length - 1];
  const total = last?.[0] === "Total" ? last : undefined;
  const body = total ? r.rows.slice(0, -1) : r.rows;
  return (
    <div className="my-4 overflow-auto print:overflow-visible">
      <h2>{r.title}</h2>
      <table className="w-full text-left text-sm report-table">
        <thead>
          <tr>
            {r.columns.map((x) => (
              <th className="p-2 break-words" key={x}>
                {x}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((line, i) => (
            <tr key={i}>
              {line.map((v, j) => (
                <td
                  key={j}
                  className={
                    "p-2 border-t break-words" +
                    // Codes, dates and amounts stay on one line.
                    (v.length <= 16 && !v.includes(" ")
                      ? " whitespace-nowrap"
                      : "")
                  }
                >
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {total && (
          <tfoot>
            <tr className="report-total">
              {total.map((v, j) => (
                <th key={j} className="p-2 border-t text-left">
                  {v}
                </th>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
      {Object.keys(r.totals_paisa).length > 0 && (
        <p className="report-totals">
          {Object.entries(r.totals_paisa).map(([k, v]) => (
            <strong key={k}>
              {(k === "Net pay" ? "Net Pay" : k) + ": " + money(v ?? 0)}{" "}
            </strong>
          ))}
        </p>
      )}
      {r.title.startsWith("Salary slip") && (
        <div className="report-signatures flex justify-between mt-16 mb-4">
          <span className="border-t pt-2">Employee Signature</span>
          <span className="border-t pt-2">Authorized Signature</span>
        </div>
      )}
    </div>
  );
}
/**
 * Full-screen print preview announced as a modal dialog: focus moves to its
 * first control and stays inside, Escape closes it, and focus returns to the
 * control that opened it.
 */
export function Preview({
  label,
  close,
  opener,
  children,
}: {
  label: string;
  close: () => void;
  /** Control to refocus on close, when it was disabled while the preview loaded. */
  opener?: Element | null;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null),
    closing = useRef(close);
  closing.current = close;
  useEffect(() => {
    const previous = opener ?? document.activeElement,
      box = ref.current;
    box?.querySelector<HTMLElement>("button")?.focus();
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        closing.current();
      } else if (e.key === "Tab" && box) {
        const items = Array.from(
          box.querySelectorAll<HTMLElement>("button, a[href], [tabindex='0']"),
        );
        if (!items.length) return;
        const first = items[0],
          last = items[items.length - 1];
        if (!box.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      className="preview"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      ref={ref}
    >
      {children}
    </div>
  );
}
export function Output({
  template,
  id,
  filters,
  label,
  text = false,
}: {
  template: string;
  id?: string;
  filters?: object;
  label: string;
  text?: boolean;
}) {
  const [result, set] = useState<PrintData>(),
    [message, tell] = useState("");
  if (useEmergency()) return null;
  async function run() {
    try {
      tell("");
      const r = (
        await request<PrintData>("/outputs/" + template, "POST", {
          id,
          filters,
          format: text ? "text" : "a4",
        })
      ).data;
      if (text && r.text) {
        try {
          await navigator.clipboard.writeText(r.text);
          tell("Copied");
        } catch {
          tell(r.text);
        }
      } else set(r);
    } catch (e) {
      tell((e as Error).message);
    }
  }
  return (
    <>
      <Button variant="outline" onClick={run}>
        {label}
      </Button>
      {message && (
        <span role="status" className="whitespace-pre-wrap select-text">
          {message}
        </span>
      )}
      {result &&
        createPortal(
          <Preview label={label + " preview"} close={() => set(undefined)}>
            <div className="flex gap-2 justify-center print:hidden">
              <Button onClick={() => set(undefined)}>Close preview</Button>
              <Button onClick={() => window.print()}>Print A4</Button>
            </div>
            <article className="paper">
              <header>
                <Seal />
                {result.branding}, {result.as_of}
              </header>
              {result.sections.map((r, i) => (
                <Table key={i} r={r} />
              ))}
            </article>
          </Preview>,
          document.querySelector("main")!,
        )}
    </>
  );
}
